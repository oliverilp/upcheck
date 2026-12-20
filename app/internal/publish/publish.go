// Package publish writes status.json: to S3 behind CloudFront in Lambda, or to a local
// file that Vite serves in development.
package publish

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// Headers of status.json. Browsers and CloudFront may reuse it for 30 s; the checker
// rewrites it every minute.
const (
	ContentType  = "application/json"
	CacheControl = "public, max-age=30"
)

// Publisher replaces status.json.
type Publisher interface {
	Publish(ctx context.Context, statusJSON []byte) error
}

// File writes status.json to a local path atomically (temp file, then rename), so a
// reader never sees half a file.
type File struct {
	Path string
}

// Publish implements Publisher.
func (f File) Publish(_ context.Context, statusJSON []byte) error {
	dir := filepath.Dir(f.Path)
	if err := os.MkdirAll(dir, 0o755); err != nil { //nolint:gosec // a public file served by Vite
		return fmt.Errorf("create %s: %w", dir, err)
	}
	tmp, err := os.CreateTemp(dir, ".status-*.json")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	defer func() { _ = os.Remove(tmp.Name()) }() // no-op after a successful rename
	if _, err := tmp.Write(statusJSON); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write %s: %w", tmp.Name(), err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close %s: %w", tmp.Name(), err)
	}
	if err := os.Chmod(tmp.Name(), 0o644); err != nil { //nolint:gosec // a public file
		return fmt.Errorf("chmod %s: %w", tmp.Name(), err)
	}
	if err := os.Rename(tmp.Name(), f.Path); err != nil {
		return fmt.Errorf("replace %s: %w", f.Path, err)
	}
	return nil
}

// S3API is the part of the S3 client the publisher uses.
type S3API interface {
	PutObject(ctx context.Context, in *s3.PutObjectInput, optFns ...func(*s3.Options)) (*s3.PutObjectOutput, error)
}

// S3 overwrites status.json in the site bucket.
type S3 struct {
	Client S3API
	Bucket string
	Key    string
}

// Publish implements Publisher.
func (p S3) Publish(ctx context.Context, statusJSON []byte) error {
	_, err := p.Client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:       aws.String(p.Bucket),
		Key:          aws.String(p.Key),
		Body:         bytes.NewReader(statusJSON),
		ContentType:  aws.String(ContentType),
		CacheControl: aws.String(CacheControl),
	})
	if err != nil {
		return fmt.Errorf("put s3://%s/%s: %w", p.Bucket, p.Key, err)
	}
	return nil
}
