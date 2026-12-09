CREATE TABLE "segment_reports" (
	"cik" integer NOT NULL,
	"accn" text NOT NULL,
	"status" text NOT NULL,
	"result" jsonb,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "segment_reports_cik_accn_pk" PRIMARY KEY("cik","accn")
);
