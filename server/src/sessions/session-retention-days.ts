/** How long the server keeps sessions and the data that expires with them, in days. */
export function sessionRetentionDays(): number {
  return Number(process.env.SESSION_RETENTION_DAYS) || 30;
}
