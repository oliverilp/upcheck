A self-signed certificate for 127.0.0.1 and example.com (not "localhost"), valid for 100
years, used only by the probe's TLS tests. The key is test-only and protects nothing; it is
committed so the tests need no setup. Recreate with:

    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -keyout test-key.pem -out test-cert.pem -days 36500 -subj "/CN=upcheck test" \
      -addext "subjectAltName=IP:127.0.0.1,DNS:example.com" \
      -addext "basicConstraints=critical,CA:TRUE" \
      -addext "keyUsage=critical,digitalSignature,keyCertSign"
