# LinkShell 0.1.1

December 4, 2026

- Right-click a terminal tab and choose **Refresh** to redraw its display or **Clear** to clear its scrollback and move the current prompt line to the top. Both actions keep the session open.
- Right-click a file tab to refresh its current folder, or a web tab to reload its page.
- Folder uploads show the filename, percentage, bytes transferred, and current upload speed. The completion message shows the average speed. You can pick or drop more files while an upload runs. Each queued upload keeps the folder you chose.
- The SSH file panel uses its own connection so you can keep typing in the terminal during transfers. Servers with multi-factor authentication may prompt again when you open the panel.
- Large files stream from disk. SFTP can keep up to 32 writes in flight, and S3 can upload four parts at once. The maximum file size depends on the destination.
