CREATE TABLE "daily_prices" (
	"symbol" text NOT NULL,
	"date" date NOT NULL,
	"open" double precision NOT NULL,
	"high" double precision NOT NULL,
	"low" double precision NOT NULL,
	"close" double precision NOT NULL,
	"volume" double precision NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_prices_symbol_date_pk" PRIMARY KEY("symbol","date")
);
--> statement-breakpoint
CREATE TABLE "price_series" (
	"symbol" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"covers" date NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL
);
