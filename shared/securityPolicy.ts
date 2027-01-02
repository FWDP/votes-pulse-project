export function webContentSecurityPolicy(apiUrl?: string, uploadOrigin?: string): string {
  let connect = "'self'"
  if (apiUrl) {
    const url = new URL(apiUrl)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The API URL must use HTTP or HTTPS.')
    connect += ` ${url.origin}`
  }
  if (uploadOrigin) {
    const url = new URL(uploadOrigin)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Upload storage must use an HTTPS origin.')
    connect += ` ${url.origin}`
  }
  return `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src ${connect}`
}
