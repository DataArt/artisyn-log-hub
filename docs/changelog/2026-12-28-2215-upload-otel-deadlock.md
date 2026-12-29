# Uploads no longer deadlock with OpenTelemetry processing

- A transcript upload and the background OpenTelemetry processing of the same session could block each other in the database. The upload was retried automatically, but could fail after five such collisions. The two no longer wait for each other in a circle.
- After a temporary database error the OpenTelemetry processing now keeps the session queued and tries again, instead of dropping it from the queue.
- Dependencies with known critical and high vulnerabilities are updated or removed, in Log Hub and in Work Hub; among them the mail library (nodemailer 11, a TLS downgrade issue). An invalid address in `SMTP_FROM` is now refused instead of repaired.
