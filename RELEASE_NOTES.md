# LinkShell 0.1.1

December 4, 2026

- Right-click a terminal tab and choose **Refresh** to redraw its display or **Clear** to clear its scrollback and move the current prompt line to the top. Both actions keep the session open.
- Right-click a file tab to refresh its current folder, or a web tab to reload its page.
- Folder uploads now show the filename, percentage, and bytes transferred. You can pick or drop more files while an upload runs. Each queued upload keeps the folder you chose.
- Large files stream from disk, and S3 uses multipart uploads. The maximum file size depends on the destination.
