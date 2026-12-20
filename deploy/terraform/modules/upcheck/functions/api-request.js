// Viewer request, /api/* (cloudfront-js-2.0). The cache-key guardrail: only the query
// parameters the API reads reach the cache key and the origin, sorted and single-valued, so
// junk or reordered query strings can't bypass the cache and reach Lambda. The managed
// UseOriginCacheControlHeaders-QueryStrings policy also keys on cookies and on the Origin and
// method-override headers, so those are dropped here as well.
const ALLOWED = ['days', 'ep', 'limit', 'range'] // sorted
const DROPPED_HEADERS = ['origin', 'x-http-method-override', 'x-http-method', 'x-method-override']

function handler(event) {
  const request = event.request
  const kept = {}
  for (const name of ALLOWED) {
    const param = request.querystring[name]
    if (param) {
      kept[name] = { value: param.value } // the first value only
    }
  }
  request.querystring = kept
  request.cookies = {}
  for (const header of DROPPED_HEADERS) {
    delete request.headers[header]
  }
  return request
}
