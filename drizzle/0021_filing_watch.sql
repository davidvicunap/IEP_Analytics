CREATE TABLE "filing_texts" (
	"cik" integer NOT NULL,
	"accn" text NOT NULL,
	"form" text NOT NULL,
	"filed" text NOT NULL,
	"status" text NOT NULL,
	"result" jsonb,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "filing_texts_cik_accn_pk" PRIMARY KEY("cik","accn")
);
--> statement-breakpoint
CREATE TABLE "watch_checks" (
	"cik" integer PRIMARY KEY NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watch_events" (
	"cik" integer NOT NULL,
	"key" text NOT NULL,
	"date" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"announced_at" timestamp with time zone,
	CONSTRAINT "watch_events_cik_key_pk" PRIMARY KEY("cik","key")
);
