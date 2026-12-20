//go:build integration

package dynamo_test

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/testcontainers/testcontainers-go"
	tcdynamodb "github.com/testcontainers/testcontainers-go/modules/dynamodb"

	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
	"github.com/oliverilp/upcheck/app/internal/store/dynamo"
	"github.com/oliverilp/upcheck/app/internal/store/storetest"
)

// The same image as docker-compose.yml.
const image = "amazon/dynamodb-local:3.3.0"

var (
	client    *dynamodb.Client
	tableSeq  atomic.Int64
	testStart = strconv.FormatInt(time.Now().Unix(), 36)
)

// TestMain starts one DynamoDB Local container for the package. The client finds it
// through AWS_ENDPOINT_URL_DYNAMODB, exactly as in local development.
func TestMain(m *testing.M) {
	os.Exit(run(m))
}

func run(m *testing.M) int {
	ctx := context.Background()
	container, err := tcdynamodb.Run(ctx, image)
	if err != nil {
		fmt.Fprintln(os.Stderr, "start DynamoDB Local (is Docker running?):", err)
		return 1
	}
	defer func() { _ = testcontainers.TerminateContainer(container) }()

	hostPort, err := container.ConnectionString(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	for k, v := range map[string]string{
		"AWS_ENDPOINT_URL_DYNAMODB": "http://" + hostPort,
		"AWS_REGION":                "eu-north-1",
		"AWS_ACCESS_KEY_ID":         "test",
		"AWS_SECRET_ACCESS_KEY":     "test",
	} {
		_ = os.Setenv(k, v)
	}
	_ = os.Unsetenv("AWS_PROFILE")
	cfg, err := awsconfig.LoadDefaultConfig(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	client = dynamodb.NewFromConfig(cfg)
	return m.Run()
}

// newTable creates a fresh table, so tests can run in parallel without sharing data.
func newTable(t *testing.T) string {
	t.Helper()
	name := fmt.Sprintf("upcheck-test-%s-%d", testStart, tableSeq.Add(1))
	if err := dynamo.CreateTable(context.Background(), client, name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dynamo.DeleteTable(context.Background(), client, name) })
	return name
}

func TestStoreSuite(t *testing.T) {
	storetest.Run(t, func(t *testing.T) store.Store { return dynamo.New(client, newTable(t)) })
}

func TestCreateTableIsIdempotentAndEnablesTTL(t *testing.T) {
	ctx := context.Background()
	name := newTable(t)
	if err := dynamo.CreateTable(ctx, client, name); err != nil {
		t.Fatalf("second CreateTable: %v", err)
	}
	out, err := client.DescribeTimeToLive(ctx, &dynamodb.DescribeTimeToLiveInput{TableName: &name})
	if err != nil {
		t.Fatal(err)
	}
	d := out.TimeToLiveDescription
	if d == nil || d.TimeToLiveStatus != types.TimeToLiveStatusEnabled || aws.ToString(d.AttributeName) != "ttl" {
		t.Fatalf("TTL = %+v", d)
	}
}

func TestTTLAttributes(t *testing.T) {
	ctx := context.Background()
	name := newTable(t)
	s := dynamo.New(client, name)
	at := storetest.Base.Add(17 * time.Minute)
	if _, err := s.RecordCheck(ctx, monitor.CheckResult{EndpointID: "a", At: at, OK: true, Latency: time.Millisecond}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveState(ctx, monitor.NewState("a", at)); err != nil {
		t.Fatal(err)
	}
	tr := monitor.Transition{EndpointID: "a", From: monitor.StatusUp, To: monitor.StatusDown, At: at, IncidentStart: at, Reason: "x"}
	if err := s.SaveTransition(ctx, monitor.NewState("a", at), tr); err != nil {
		t.Fatal(err)
	}

	hour := monitor.HourStart(at)
	unix := func(t time.Time) string { return fmt.Sprintf("%010d", t.Unix()) }
	tests := []struct {
		pk, sk  string
		wantTTL *time.Time
	}{
		{"EP#a", "C#" + unix(at), ptr(at.Add(store.CheckTTL))},
		{"EP#a", "H#" + unix(hour), ptr(hour.Add(store.HourlyTTL))},
		{"EP#a", "D#2026-12-20", nil},
		{"STATE", "a", nil},
		{"INC", unix(at) + "#a", nil},
		{"EP#a", "I#" + unix(at), nil},
	}
	for _, tt := range tests {
		out, err := client.GetItem(ctx, &dynamodb.GetItemInput{
			TableName: &name,
			Key: map[string]types.AttributeValue{
				"PK": &types.AttributeValueMemberS{Value: tt.pk},
				"SK": &types.AttributeValueMemberS{Value: tt.sk},
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if out.Item == nil {
			t.Errorf("%s/%s: missing", tt.pk, tt.sk)
			continue
		}
		got, has := out.Item["ttl"].(*types.AttributeValueMemberN)
		switch {
		case tt.wantTTL == nil && has:
			t.Errorf("%s/%s: unexpected ttl %s", tt.pk, tt.sk, got.Value)
		case tt.wantTTL != nil && !has:
			t.Errorf("%s/%s: no ttl attribute", tt.pk, tt.sk)
		case tt.wantTTL != nil && got.Value != strconv.FormatInt(tt.wantTTL.Unix(), 10):
			t.Errorf("%s/%s: ttl %s, want %d", tt.pk, tt.sk, got.Value, tt.wantTTL.Unix())
		}
	}
}

// The hourly TTL is set by the first check of the hour and not moved by later ones.
func TestHourlyTTLIsSetOnce(t *testing.T) {
	ctx := context.Background()
	name := newTable(t)
	s := dynamo.New(client, name)
	for i := range 3 {
		at := storetest.Base.Add(time.Duration(i*20) * time.Minute)
		if _, err := s.RecordCheck(ctx, monitor.CheckResult{EndpointID: "a", At: at, OK: true}); err != nil {
			t.Fatal(err)
		}
	}
	out, err := client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &name,
		Key: map[string]types.AttributeValue{
			"PK": &types.AttributeValueMemberS{Value: "EP#a"},
			"SK": &types.AttributeValueMemberS{Value: fmt.Sprintf("H#%010d", storetest.Base.Unix())},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := strconv.FormatInt(storetest.Base.Add(store.HourlyTTL).Unix(), 10)
	if got := out.Item["ttl"].(*types.AttributeValueMemberN).Value; got != want {
		t.Errorf("ttl = %s, want %s", got, want)
	}
	if got := out.Item["total"].(*types.AttributeValueMemberN).Value; got != "3" {
		t.Errorf("total = %s, want 3", got)
	}
}

func ptr[T any](v T) *T { return &v }
