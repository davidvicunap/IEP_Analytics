// A small data set written by hand, in the SEC's columns; thirteenF.test.ts works out its answers.
export const SUBMISSION = [
  "ACCESSION_NUMBER\tFILING_DATE\tSUBMISSIONTYPE\tCIK\tPERIODOFREPORT",
  "A1\t01-AUG-2026\t13F-HR\t0000000101\t30-JUN-2026", // fund 101's original…
  "A2\t20-AUG-2026\t13F-HR/A\t0000000101\t30-JUN-2026", // …restated: A2 replaces A1
  "A3\t25-AUG-2026\t13F-HR/A\t0000000101\t30-JUN-2026", // new holdings after A2: added
  "B1\t10-AUG-2026\t13F-HR\t0000000202\t30-JUN-2026",
  "B0\t05-AUG-2026\t13F-HR/A\t0000000202\t30-JUN-2026", // new holdings filed before B1: not added
  "C1\t12-AUG-2026\t13F-NT\t0000000303\t30-JUN-2026", // a notice: someone else reports
  "D1\t14-AUG-2026\t13F-HR\t0000000404\t31-MAR-2026", // a late report for the quarter before
  "E1\t14-AUG-2026\t13F-HR\t0000000505\t30-JUN-2026", // a combination report counts
].join("\n");

export const COVERPAGE = [
  "ACCESSION_NUMBER\tREPORTCALENDARORQUARTER\tISAMENDMENT\tAMENDMENTNO\tAMENDMENTTYPE\tFILINGMANAGER_NAME\tREPORTTYPE",
  "A1\t30-JUN-2026\tN\t\t\tFund One\t13F HOLDINGS REPORT",
  "A2\t30-JUN-2026\tY\t1\tRESTATEMENT\tFund One LLC\t13F HOLDINGS REPORT",
  "A3\t30-JUN-2026\tY\t2\tNEW HOLDINGS\tFund One LLC\t13F HOLDINGS REPORT",
  "B1\t30-JUN-2026\t\t\t\tFund Two\t13F HOLDINGS REPORT",
  "B0\t30-JUN-2026\tY\t1\tNEW HOLDINGS\tFund Two\t13F HOLDINGS REPORT",
  "C1\t30-JUN-2026\tN\t\t\tFund Three\t13F NOTICE",
  "D1\t31-MAR-2026\tN\t\t\tFund Four\t13F HOLDINGS REPORT",
  "E1\t30-JUN-2026\tN\t\t\tFund Five\t13F COMBINATION REPORT",
].join("\n");

export const H = "ACCESSION_NUMBER\tINFOTABLE_SK\tNAMEOFISSUER\tTITLEOFCLASS\tCUSIP\tFIGI\tVALUE\tSSHPRNAMT\tSSHPRNAMTTYPE\tPUTCALL\tINVESTMENTDISCRETION";
export const row = (acc: string, cusip: string, value: number, shares: number, type = "SH", putCall = "") => [acc, "1", "ISSUER", "COM", cusip, "", value, shares, type, putCall, "SOLE"].join("\t");
export const INFOTABLE = [
  H,
  row("A1", "594918104", 1000, 10), // replaced by A2
  row("A2", "594918104", 4000, 20),
  row("A2", "594918104", 2000, 10) + "\r", // a second line for the same security is added
  row("A2", "594918104", 9999, 99, "SH", "Call"), // an option
  row("A3", "594918104", 1000, 5),
  row("A3", "67066g104", 500, 5), // lower case
  row("B1", "594918104", 3500, 35),
  row("B1", "191216100", 100, 1000, "PRN"), // a principal amount
  row("B0", "594918104", 100, 1),
  row("E1", "594918104", 0, 0),
  row("E1", "46625H100", 700, 7), // not asked for
  row("D1", "594918104", 100, 100),
  row("X9", "594918104", 100, 100), // no such filing
].join("\n");
