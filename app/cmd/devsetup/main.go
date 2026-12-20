// Command devsetup prepares DynamoDB Local for development: it creates the table with TTL
// and can load a year of fake history. It refuses to touch anything but a local endpoint.
//
//	go run ./cmd/devsetup [--reset] [--seed]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"github.com/oliverilp/upcheck/app/internal/awsenv"
	"github.com/oliverilp/upcheck/app/internal/configsource"
	"github.com/oliverilp/upcheck/app/internal/devseed"
	"github.com/oliverilp/upcheck/app/internal/store/dynamo"
)

func main() {
	reset := flag.Bool("reset", false, "delete the table first (all local data is lost)")
	seed := flag.Bool("seed", false, "load a year of fake history for the configured endpoints")
	flag.Parse()

	if err := run(*reset, *seed); err != nil {
		fmt.Fprintln(os.Stderr, "devsetup:", err)
		os.Exit(1)
	}
}

func run(reset, seed bool) error {
	// Never against real AWS: this deletes and overwrites data.
	if err := awsenv.RequireLocalDynamoDB(false); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	cfg, err := configsource.File{Path: awsenv.Getenv(awsenv.EnvConfigFile, awsenv.DefaultConfigFile)}.Load(ctx)
	if err != nil {
		return err
	}
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}
	client := dynamodb.NewFromConfig(awsCfg)
	table := awsenv.TableName()

	if reset {
		if err := dynamo.DeleteTable(ctx, client, table); err != nil {
			return err
		}
		fmt.Printf("deleted table %s\n", table)
	}
	if err := dynamo.CreateTable(ctx, client, table); err != nil {
		return err
	}
	fmt.Printf("table %s is ready (TTL on \"ttl\")\n", table)

	if !seed {
		return nil
	}
	start := time.Now()
	bulk := devseed.Generate(cfg, time.Now())
	if err := dynamo.New(client, table).Load(ctx, bulk); err != nil {
		return err
	}
	fmt.Printf("seeded %d endpoints: %d raw checks, %d days, %d incidents (%s)\n",
		len(bulk.States), len(bulk.Checks), devseed.DailyDays, len(bulk.Incidents), time.Since(start).Round(time.Millisecond))
	return nil
}
