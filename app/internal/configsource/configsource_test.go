package configsource

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/aws/aws-sdk-go-v2/service/ssm/types"

	"github.com/oliverilp/upcheck/app/internal/config"
)

const validYAML = `
site:
  title: Example Status
endpoints:
  - id: website
    name: Website
    group: Public
    url: https://www.example.com
`

func TestFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.yaml")

	_, err := File{Path: path}.Load(context.Background())
	if err == nil || !strings.Contains(err.Error(), "does not exist") || !strings.Contains(err.Error(), "task setup") {
		t.Fatalf("missing file: err = %v", err)
	}

	if err := os.WriteFile(path, []byte(validYAML), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := File{Path: path}.Load(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Site.Title != "Example Status" || len(cfg.Endpoints) != 1 {
		t.Errorf("cfg = %+v", cfg)
	}

	if err := os.WriteFile(path, []byte("endpoints: []\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := (File{Path: path}).Load(context.Background()); err == nil || !strings.Contains(err.Error(), path) {
		t.Errorf("invalid file: err = %v, want one naming the path", err)
	}
}

type fakeSSM struct {
	value string
	err   error
	got   *ssm.GetParameterInput
}

func (f *fakeSSM) GetParameter(_ context.Context, in *ssm.GetParameterInput, _ ...func(*ssm.Options)) (*ssm.GetParameterOutput, error) {
	f.got = in
	if f.err != nil {
		return nil, f.err
	}
	return &ssm.GetParameterOutput{Parameter: &types.Parameter{Name: in.Name, Value: aws.String(f.value)}}, nil
}

func TestSSM(t *testing.T) {
	client := &fakeSSM{value: validYAML}
	cfg, err := SSM{Client: client, Name: "/upcheck/config"}.Load(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Endpoints) != 1 || aws.ToString(client.got.Name) != "/upcheck/config" || !aws.ToBool(client.got.WithDecryption) {
		t.Errorf("cfg = %+v, input = %+v", cfg, client.got)
	}

	client.err = errors.New("AccessDenied")
	if _, err := (SSM{Client: client, Name: "/upcheck/config"}).Load(context.Background()); err == nil || !strings.Contains(err.Error(), "/upcheck/config") {
		t.Errorf("err = %v, want one naming the parameter", err)
	}

	client.err, client.value = nil, "endpoints: []"
	if _, err := (SSM{Client: client, Name: "/upcheck/config"}).Load(context.Background()); err == nil {
		t.Error("expected a validation error")
	}
}

type scripted []error

func (s *scripted) Load(context.Context) (config.Config, error) {
	err := (*s)[0]
	*s = (*s)[1:]
	if err != nil {
		return config.Config{}, err
	}
	return config.Config{Site: config.Site{Title: "loaded"}}, nil
}

func TestReloaderKeepsTheLastGoodConfig(t *testing.T) {
	boom := errors.New("boom")
	r := &Reloader{Source: &scripted{boom, nil, boom}}
	ctx := context.Background()

	if _, ok, err := r.Load(ctx); ok || !errors.Is(err, boom) {
		t.Fatalf("first load: ok = %v, err = %v", ok, err)
	}
	if cfg, ok, err := r.Load(ctx); !ok || err != nil || cfg.Site.Title != "loaded" {
		t.Fatalf("second load: %+v, %v, %v", cfg, ok, err)
	}
	cfg, ok, err := r.Load(ctx)
	if !ok || !errors.Is(err, boom) || cfg.Site.Title != "loaded" {
		t.Fatalf("third load: %+v, %v, %v", cfg, ok, err)
	}
}
