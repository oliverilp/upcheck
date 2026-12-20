package secrets

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/aws/aws-sdk-go-v2/service/ssm/types"
)

func TestKeysFor(t *testing.T) {
	got := KeysFor([]string{"discord", "telegram"})
	want := []Key{DiscordWebhookURL, TelegramBotToken, TelegramChatID}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("KeysFor = %v", got)
	}
	if KeysFor(nil) != nil {
		t.Error("no notifiers should need no secrets")
	}
}

func TestEnv(t *testing.T) {
	t.Setenv("TELEGRAM_BOT_TOKEN", "123:abc")
	t.Setenv("DISCORD_WEBHOOK_URL", "")
	if v, err := (Env{}).Get(context.Background(), TelegramBotToken); err != nil || v != "123:abc" {
		t.Errorf("Get = %q, %v", v, err)
	}
	if _, err := (Env{}).Get(context.Background(), DiscordWebhookURL); !errors.Is(err, ErrMissing) || !strings.Contains(err.Error(), "DISCORD_WEBHOOK_URL") {
		t.Errorf("missing secret error = %v", err)
	}
}

type fakeSSM struct {
	calls int
	in    *ssm.GetParametersInput
	out   *ssm.GetParametersOutput
}

func (f *fakeSSM) GetParameters(_ context.Context, in *ssm.GetParametersInput, _ ...func(*ssm.Options)) (*ssm.GetParametersOutput, error) {
	f.calls++
	f.in = in
	return f.out, nil
}

func TestLoadSSMReadsOnceWithDecryption(t *testing.T) {
	fake := &fakeSSM{out: &ssm.GetParametersOutput{Parameters: []types.Parameter{
		{Name: aws.String("/upcheck/telegram-bot-token"), Value: aws.String("123:abc")},
		{Name: aws.String("/upcheck/telegram-chat-id"), Value: aws.String("-100")},
	}}}
	s, err := LoadSSM(context.Background(), fake, "/upcheck/", TelegramBotToken, TelegramChatID)
	if err != nil {
		t.Fatal(err)
	}
	if !aws.ToBool(fake.in.WithDecryption) || !reflect.DeepEqual(fake.in.Names, []string{"/upcheck/telegram-bot-token", "/upcheck/telegram-chat-id"}) {
		t.Errorf("GetParameters input = %+v", fake.in)
	}
	for range 3 {
		if v, err := s.Get(context.Background(), TelegramChatID); err != nil || v != "-100" {
			t.Fatalf("Get = %q, %v", v, err)
		}
	}
	if fake.calls != 1 {
		t.Errorf("GetParameters called %d times, want once", fake.calls)
	}
	if _, err := s.Get(context.Background(), DiscordWebhookURL); !errors.Is(err, ErrMissing) {
		t.Errorf("unloaded key: %v", err)
	}
}

func TestLoadSSMReportsMissingParameters(t *testing.T) {
	fake := &fakeSSM{out: &ssm.GetParametersOutput{InvalidParameters: []string{"/upcheck/discord-webhook-url"}}}
	_, err := LoadSSM(context.Background(), fake, "/upcheck/", DiscordWebhookURL)
	if !errors.Is(err, ErrMissing) || !strings.Contains(err.Error(), "/upcheck/discord-webhook-url") {
		t.Errorf("err = %v", err)
	}
	none, err := LoadSSM(context.Background(), fake, "/upcheck/")
	if err != nil || none == nil || fake.calls != 1 {
		t.Errorf("no keys should skip the call: %v, calls %d", err, fake.calls)
	}
}
