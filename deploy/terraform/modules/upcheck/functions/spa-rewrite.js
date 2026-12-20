// Viewer request, default behaviour (cloudfront-js-2.0). Single-page app routing: a path whose
// last segment has no file extension (/, /incidents, /endpoints/web) gets index.html, and the
// client-side router takes it from there. Files such as /status.json and /assets/*.js pass
// through unchanged.
function handler(event) {
  const request = event.request
  const last = request.uri.substring(request.uri.lastIndexOf('/') + 1)
  if (last.indexOf('.') === -1) {
    request.uri = '/index.html'
  }
  return request
}
