package publish

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

func TestFileReplacesAtomically(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "public", "status.json")
	f := File{Path: path}

	for _, body := range []string{`{"v":1}`, `{"v":2}`} {
		if err := f.Publish(context.Background(), []byte(body)); err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(path)
		if err != nil || string(got) != body {
			t.Fatalf("file = %q, %v", got, err)
		}
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 1 {
		t.Errorf("leftover temp files: %v", entries)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o644 {
		t.Errorf("mode = %v", info.Mode())
	}
}

type fakeS3 struct {
	in  *s3.PutObjectInput
	err error
}

func (f *fakeS3) PutObject(_ context.Context, in *s3.PutObjectInput, _ ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	f.in = in
	return &s3.PutObjectOutput{}, f.err
}

func TestS3SetsHeaders(t *testing.T) {
	fake := &fakeS3{}
	p := S3{Client: fake, Bucket: "site", Key: "status.json"}
	if err := p.Publish(context.Background(), []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(fake.in.Body)
	if aws.ToString(fake.in.Bucket) != "site" || aws.ToString(fake.in.Key) != "status.json" || string(body) != "{}" ||
		aws.ToString(fake.in.ContentType) != "application/json" || aws.ToString(fake.in.CacheControl) != "public, max-age=30" {
		t.Errorf("PutObject input = %+v", fake.in)
	}

	fake.err = errors.New("denied")
	if err := p.Publish(context.Background(), []byte(`{}`)); err == nil {
		t.Error("expected the S3 error")
	}
}
