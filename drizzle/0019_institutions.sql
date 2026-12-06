CREATE TABLE "cusips" (
	"symbol" text PRIMARY KEY NOT NULL,
	"cusip" text,
	"seen_on" date,
	"source" text,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inst_coverage" (
	"period" date NOT NULL,
	"cusip" text NOT NULL,
	CONSTRAINT "inst_coverage_period_cusip_pk" PRIMARY KEY("period","cusip")
);
--> statement-breakpoint
CREATE TABLE "inst_positions" (
	"period" date NOT NULL,
	"cusip" text NOT NULL,
	"cik" integer NOT NULL,
	"name" text NOT NULL,
	"shares" double precision NOT NULL,
	"value" double precision NOT NULL,
	CONSTRAINT "inst_positions_period_cusip_cik_pk" PRIMARY KEY("period","cusip","cik")
);
--> statement-breakpoint
CREATE TABLE "inst_quarters" (
	"period" date PRIMARY KEY NOT NULL,
	"file" text NOT NULL,
	"received_from" date NOT NULL,
	"received_to" date NOT NULL,
	"published_at" timestamp with time zone,
	"managers" integer,
	"status" text NOT NULL,
	"reason" text,
	"processed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "inst_positions_cusip_idx" ON "inst_positions" USING btree ("cusip","period");