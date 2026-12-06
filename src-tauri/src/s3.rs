// S3 (Amazon or compatible such as MinIO) for the file browser. Kept in its own file and behind the
// "s3" cargo feature, so it can be switched off without touching anything else.
use crate::state::*;
use aws_sdk_s3::{
    config::{BehaviorVersion, Credentials, Region},
    error::DisplayErrorContext,
    primitives::{ByteStream, Length, SdkBody},
    types::{ChecksumAlgorithm, CompletedMultipartUpload, CompletedPart},
    Client,
};
use serde_json::{json, Value};
use futures_util::{stream::FuturesUnordered, StreamExt};
use http_body_util::BodyExt;
use std::sync::{Arc, atomic::{AtomicU64, Ordering}};
use tokio::io::AsyncWriteExt;

fn ae<E: std::error::Error>(e: E) -> String { DisplayErrorContext(&e).to_string() }

// S3 accepts at most 10,000 parts. Read each range directly from disk, even for very large parts.
fn part_size(size: u64) -> u64 { (8 * 1024 * 1024).max(size.div_ceil(10_000)) }

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn s3_part_length_and_retry_progress() {
        let size = 5u64 << 40;
        assert!(size.div_ceil(part_size(size)) <= 10_000);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("source");
        tokio::fs::write(&path, b"firstsecond").await.unwrap();
        let sent = Arc::new(AtomicU64::new(0));
        let first = upload_body(path.to_str().unwrap(), 0, 5, sent.clone()).await.unwrap();
        let body = upload_body(path.to_str().unwrap(), 5, 6, sent.clone()).await.unwrap();
        assert_eq!(body.size_hint(), (6, Some(6)));
        let body = body.into_inner();
        let retry = body.try_clone().unwrap();
        for request in [ByteStream::new(body), ByteStream::new(retry)] {
            assert_eq!(&request.collect().await.unwrap().into_bytes()[..], b"second");
            assert_eq!(sent.load(Ordering::Relaxed), 6);
        }
        assert_eq!(&first.collect().await.unwrap().into_bytes()[..], b"first");
        assert_eq!(sent.load(Ordering::Relaxed), 11);
    }
}

async fn upload_body(path: &str, offset: u64, len: u64, sent: Arc<AtomicU64>) -> Result<ByteStream, String> {
    let stream = ByteStream::read_from().path(path).offset(offset).length(Length::Exact(len))
        .buffer_size(256 * 1024).build().await.map_err(|e| e.to_string())?;
    let part_bytes = Arc::new(AtomicU64::new(0));
    Ok(stream.map(move |body| {
        let sent = sent.clone();
        let part_bytes = part_bytes.clone();
        let mut position = 0;
        SdkBody::from_body_1_x(body.inspect_frame(move |frame| {
            if let Some(data) = frame.data_ref() {
                position += data.len() as u64;
                // Replaying a request must not count its bytes twice.
                let previous = part_bytes.fetch_max(position, Ordering::Relaxed);
                sent.fetch_add(position.saturating_sub(previous), Ordering::Relaxed);
            }
        }))
    }))
}

pub struct S3 {
    client: Client,
    bucket: Option<String>,
}

fn norm(p: &str) -> String {
    let parts: Vec<&str> = p.split('/').filter(|x| !x.is_empty() && *x != ".").collect();
    format!("/{}", parts.join("/"))
}
fn parent(p: &str) -> String {
    crate::files::posix_parent(p)
}

impl S3 {
    pub fn new(c: &Value) -> Result<Self, String> {
        let region = opt(c, "region").unwrap_or_else(|| "us-east-1".into());
        let mut b = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new(region))
            .credentials_provider(Credentials::new(s(c, "accessKey"), s(c, "secretKey"), None, None, "linkshell"));
        if let Some(ep) = opt(c, "endpoint") { b = b.endpoint_url(ep).force_path_style(true); }
        Ok(Self { client: Client::from_conf(b.build()), bucket: opt(c, "bucket") })
    }

    /// "/bucket/a/b" -> ("bucket", "a/b"); with a fixed bucket in the connection, the path is the key.
    fn loc(&self, p: &str) -> (String, String) {
        let mut parts: Vec<&str> = p.split('/').filter(|x| !x.is_empty()).collect();
        let bucket = match &self.bucket { Some(b) => b.clone(), None => if parts.is_empty() { String::new() } else { parts.remove(0).to_string() } };
        (bucket, parts.join("/"))
    }

    pub async fn list(&self, dir: Option<String>) -> Result<Value, String> {
        let d = norm(&dir.unwrap_or_default());
        if self.bucket.is_none() && d == "/" {
            let r = self.client.list_buckets().send().await.map_err(ae)?;
            let items: Vec<Value> = r.buckets().iter().map(|b| {
                let n = b.name().unwrap_or_default();
                json!({ "name": n, "dir": true, "size": 0, "mtime": b.creation_date().map(|t| t.secs() * 1000).unwrap_or(0), "path": format!("/{n}") })
            }).collect();
            return Ok(json!({ "dir": "/", "parent": "/", "items": items }));
        }
        let (bucket, key) = self.loc(&d);
        let prefix = if key.is_empty() { String::new() } else { format!("{key}/") };
        let r = self.client.list_objects_v2().bucket(&bucket).prefix(&prefix).delimiter("/").send().await.map_err(ae)?;
        let mut items = vec![];
        for p in r.common_prefixes() {
            let full = p.prefix().unwrap_or_default();
            let n = full.get(prefix.len()..full.len().saturating_sub(1)).unwrap_or_default();
            items.push(json!({ "name": n, "dir": true, "size": 0, "path": format!("{}/{n}", d.trim_end_matches('/')) }));
        }
        for o in r.contents() {
            let k = o.key().unwrap_or_default();
            if k == prefix { continue; }
            let n = &k[prefix.len().min(k.len())..];
            items.push(json!({ "name": n, "dir": false, "size": o.size().unwrap_or(0),
                "mtime": o.last_modified().map(|t| t.secs() * 1000).unwrap_or(0), "path": format!("{}/{n}", d.trim_end_matches('/')) }));
        }
        Ok(json!({ "dir": d, "parent": parent(&d), "items": items }))
    }

    pub async fn get(&self, remote: &str, local: &str) -> Result<(), String> {
        let (bucket, key) = self.loc(remote);
        let mut o = self.client.get_object().bucket(bucket).key(key).send().await.map_err(ae)?;
        let mut f = tokio::fs::File::create(local).await.map_err(|e| e.to_string())?;
        while let Some(chunk) = o.body.try_next().await.map_err(|e| e.to_string())? {
            f.write_all(&chunk).await.map_err(|e| e.to_string())?;
        }
        f.flush().await.map_err(|e| e.to_string())
    }

    pub async fn put(&self, local: &str, remote: &str, size: u64, sent: Arc<AtomicU64>) -> Result<(), String> {
        let (bucket, key) = self.loc(remote);
        let part_size = part_size(size);
        if size <= part_size {
            let body = upload_body(local, 0, size, sent).await?;
            return self.client.put_object().bucket(bucket).key(key).content_length(size as i64)
                .body(body).send().await.map(|_| ()).map_err(ae);
        }
        let upload = self.client.create_multipart_upload().bucket(&bucket).key(&key)
            .checksum_algorithm(ChecksumAlgorithm::Crc32).send().await.map_err(ae)?;
        let id = upload.upload_id().ok_or("S3 returned no multipart upload ID")?;
        let result = async {
            let mut parts = Vec::new();
            let send_part = |index: u64| {
                let offset = index * part_size;
                let len = part_size.min(size - offset);
                let number = index as i32 + 1;
                let request = self.client.upload_part().bucket(&bucket).key(&key).upload_id(id)
                    .part_number(number).checksum_algorithm(ChecksumAlgorithm::Crc32).content_length(len as i64);
                let sent = sent.clone();
                async move {
                    let body = upload_body(local, offset, len, sent).await?;
                    let part = request.body(body).send().await.map_err(ae)?;
                    let etag = part.e_tag().ok_or("S3 returned no part ETag")?;
                    Ok::<_, String>(CompletedPart::builder().part_number(number).e_tag(etag)
                        .set_checksum_crc32(part.checksum_crc32).build())
                }
            };
            let mut remaining = 0..size.div_ceil(part_size);
            let mut active: FuturesUnordered<_> = remaining.by_ref().take(4).map(&send_part).collect();
            while let Some(result) = active.next().await {
                match result {
                    Ok(part) => parts.push(part),
                    Err(e) => {
                        // Finish outstanding requests before aborting their multipart upload.
                        while active.next().await.is_some() {}
                        return Err(e);
                    }
                }
                if let Some(index) = remaining.next() { active.push(send_part(index)); }
            }
            parts.sort_unstable_by_key(|part| part.part_number());
            self.client.complete_multipart_upload().bucket(&bucket).key(&key).upload_id(id)
                .multipart_upload(CompletedMultipartUpload::builder().set_parts(Some(parts)).build())
                .send().await.map(|_| ()).map_err(ae)
        }.await;
        if let Err(e) = result {
            self.client.abort_multipart_upload().bucket(&bucket).key(&key).upload_id(id).send().await
                .map_err(|cleanup| format!("{e}. Could not abort the multipart upload: {}", ae(cleanup)))?;
            return Err(e);
        }
        Ok(())
    }

    pub async fn mkdir(&self, d: &str) -> Result<(), String> {
        let (bucket, key) = self.loc(d);
        self.client.put_object().bucket(bucket).key(format!("{key}/")).body(ByteStream::from_static(b"")).send().await.map(|_| ()).map_err(ae)
    }

    pub async fn rm(&self, p: &str, is_dir: bool) -> Result<(), String> {
        let (bucket, key) = self.loc(p);
        let key = if is_dir { format!("{key}/") } else { key };
        self.client.delete_object().bucket(bucket).key(key).send().await.map(|_| ()).map_err(ae)
    }

    pub async fn mv(&self, a: &str, b: &str) -> Result<(), String> {
        let (ab, ak) = self.loc(a);
        let (bb, bk) = self.loc(b);
        self.client.copy_object().bucket(&bb).key(&bk).copy_source(format!("{ab}/{ak}")).send().await.map_err(ae)?;
        self.client.delete_object().bucket(ab).key(ak).send().await.map(|_| ()).map_err(ae)
    }
}
