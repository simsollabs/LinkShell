// S3 (Amazon or compatible such as MinIO) for the file browser. Kept in its own file and behind the
// "s3" cargo feature, so it can be switched off without touching anything else.
use crate::state::*;
use aws_sdk_s3::{
    config::{BehaviorVersion, Credentials, Region},
    error::DisplayErrorContext,
    primitives::ByteStream,
    Client,
};
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;

fn ae<E: std::error::Error>(e: E) -> String { DisplayErrorContext(&e).to_string() }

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

    pub async fn put(&self, local: &str, remote: &str) -> Result<(), String> {
        let (bucket, key) = self.loc(remote);
        let body = ByteStream::from_path(local).await.map_err(|e| e.to_string())?;
        self.client.put_object().bucket(bucket).key(key).body(body).send().await.map(|_| ()).map_err(ae)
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
