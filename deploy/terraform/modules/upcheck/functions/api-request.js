// Viewer request, /api/* (cloudfront-js-2.0). Only the query parameters the API
// reads reach it, sorted and single-valued, without cookies, Origin or method-override headers.
// The runtime rejects for...of.
const ALLOWED = ['days', 'ep', 'limit', 'range'] // sorted
const DROPPED_HEADERS = ['origin', 'x-http-method-override', 'x-http-method', 'x-method-override']

function handler(event) {
  const request = event.request
  const kept = {}
  for (let i = 0; i < ALLOWED.length; i++) {
    const name = ALLOWED[i]
    const param = request.querystring[name]
    if (param) {
      kept[name] = { value: param.value } // the first value only
    }
  }
  request.querystring = kept
  request.cookies = {}
  for (let i = 0; i < DROPPED_HEADERS.length; i++) {
    delete request.headers[DROPPED_HEADERS[i]]
  }
  return request
}
