import nodemailer from 'nodemailer'

export class InvitationEmailConfigurationError extends Error {}

function emailConfiguration() {
  const host = process.env.SMTP_HOST?.trim()
  const from = process.env.EMAIL_FROM?.trim()
  const appUrl = process.env.PUBLIC_APP_URL?.trim() || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined)
  if (!host || !from || !appUrl) throw new InvitationEmailConfigurationError('Configure SMTP_HOST, EMAIL_FROM and PUBLIC_APP_URL to enable invitations.')
  if (!/^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]+$/.test(from)) throw new InvitationEmailConfigurationError('EMAIL_FROM must be a sender email address.')
  const url = new URL(appUrl)
  const localUrl = ['localhost', '127.0.0.1', '[::1]', 'votes-pulse.local', 'votes-pulse.localhost', 'votes.local'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && localUrl)) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new InvitationEmailConfigurationError('PUBLIC_APP_URL must use HTTPS, except for local development.')
  }
  const port = Number(process.env.SMTP_PORT || 587)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new InvitationEmailConfigurationError('SMTP_PORT is invalid.')
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465
  const requireTLS = process.env.SMTP_REQUIRE_TLS !== 'false'
  if (!secure && !requireTLS && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new InvitationEmailConfigurationError('TLS is required for remote SMTP delivery.')
  const user = process.env.SMTP_USER, password = process.env.SMTP_PASSWORD
  if (Boolean(user) !== Boolean(password)) throw new InvitationEmailConfigurationError('Set both SMTP_USER and SMTP_PASSWORD.')
  return { host, port, secure, requireTLS, from, url, auth: user && password ? { user, pass: password } : undefined }
}

export function emailInvitationsAvailable(): boolean {
  try { emailConfiguration(); return true } catch { return false }
}

export function invitationUrl(token: string): string {
  const url = new URL('/accept-invitation', emailConfiguration().url)
  url.hash = new URLSearchParams({ token }).toString()
  return url.toString()
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!)

export function buildInvitationEmail(details: {
  clientName: string; displayName: string; username: string; coverageLabel: string; url: string; expiresAt: string
}) {
  const expires = new Date(details.expiresAt).toUTCString()
  return {
    subject: `Your VOTES invitation · ${details.clientName.replace(/[\r\n]/g, ' ')}`,
    text: `Hello ${details.displayName},\n\nYou've been invited to ${details.clientName} on VOTES.\nUsername: ${details.username}\nCoverage: ${details.coverageLabel}\n\nSet your password and activate your account:\n${details.url}\n\nThis one-time link expires ${expires}. If you weren't expecting this invitation, contact your administrator.\n`,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1e293b;max-width:560px;margin:24px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px"><p style="color:#2563eb;font-weight:bold;letter-spacing:2px">VOTES</p><h1 style="font-size:24px">You're invited</h1><p>Hello ${escapeHtml(details.displayName)},</p><p>You've been invited to <strong>${escapeHtml(details.clientName)}</strong>.</p><p>Username: <strong>${escapeHtml(details.username)}</strong><br>Coverage: ${escapeHtml(details.coverageLabel)}</p><p><a href="${escapeHtml(details.url)}" style="display:inline-block;background:#2563eb;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">Set password and activate account</a></p><p style="font-size:13px;color:#64748b">This one-time link expires ${escapeHtml(expires)}. If you weren't expecting this invitation, contact your administrator.</p><p style="font-size:12px;word-break:break-all">Or copy this link into your browser:<br>${escapeHtml(details.url)}</p></div>`,
  }
}

export async function sendInvitationEmail(to: string, details: Parameters<typeof buildInvitationEmail>[0]): Promise<void> {
  const configuration = emailConfiguration()
  const transporter = nodemailer.createTransport({
    host: configuration.host, port: configuration.port, secure: configuration.secure,
    requireTLS: configuration.requireTLS, auth: configuration.auth,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    disableFileAccess: true, disableUrlAccess: true,
    tls: { minVersion: 'TLSv1.2' },
    logger: false, debug: false,
  })
  const result = await transporter.sendMail({ from: { name: 'VOTES', address: configuration.from }, to: { name: details.displayName, address: to }, ...buildInvitationEmail(details) })
  if (!result.accepted?.length || result.rejected?.length) throw new Error('SMTP did not accept the invitation recipient.')
}
