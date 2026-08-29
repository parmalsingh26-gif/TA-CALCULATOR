import express from 'express';
import multer from 'multer';
import { GoogleGenAI, Type } from '@google/genai';
import ExcelJS from 'exceljs';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import admin from 'firebase-admin';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import { User } from './models/user.js';
import { TABillHistory } from './models/taBillHistory.js';
import fs from 'fs';
import dotenv from 'dotenv';
import net from 'net';
import { fileURLToPath } from 'url';
import { configure as configureRailkit, trackTrain } from 'railkit';
// Load environment variables from .env.local (preferred) or .env.
// Be robust to different working directories by trying both:
// - process.cwd() (how the process was launched)
// - directory of this file (project root in this repo)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envCandidates = [
  path.join(process.cwd(), '.env.local'),
  path.join(process.cwd(), '.env'),
  path.join(__dirname, '.env.local'),
  path.join(__dirname, '.env'),
];
for (const envPath of envCandidates) {
  dotenv.config({ path: envPath });
}

const app = express();
const PREFERRED_PORT = Number(process.env.PORT) || 3005;

console.log(
  `Env loaded: GEMINI_API_KEY=${process.env.GEMINI_API_KEY ? 'set' : 'missing'}, PORT=${process.env.PORT || '(default)'}`
);

// Configure railkit
if (process.env.RAILKIT_API_KEY) {
  configureRailkit(process.env.RAILKIT_API_KEY);
  console.log('RailKit configured with API key.');
} else {
  console.log('RAILKIT_API_KEY missing. Train status feature might not work.');
}

// Indian currency number to words (Rupees) with Lakhs/Crores.
// Example: 5400 -> "Five Thousand Four Hundred Only"
function numberToWords(num: number): string {
  if (!Number.isFinite(num)) return 'Zero Only';
  const n = Math.round(Math.abs(num));
  if (n === 0) return 'Zero Only';

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (x: number) => {
    if (x === 0) return '';
    if (x < 20) return ones[x];
    const t = Math.floor(x / 10);
    const o = x % 10;
    return `${tens[t]}${o ? ` ${ones[o]}` : ''}`;
  };

  const threeDigits = (x: number) => {
    if (x === 0) return '';
    const h = Math.floor(x / 100);
    const r = x % 100;
    const hPart = h ? `${ones[h]} Hundred` : '';
    const rPart = r ? twoDigits(r) : '';
    if (hPart && rPart) return `${hPart} ${rPart}`;
    return hPart || rPart;
  };

  let remaining = n;
  const parts: string[] = [];

  const crore = Math.floor(remaining / 10000000);
  remaining %= 10000000;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);

  const lakh = Math.floor(remaining / 100000);
  remaining %= 100000;
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);

  const thousand = Math.floor(remaining / 1000);
  remaining %= 1000;
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);

  const hundredPart = threeDigits(remaining);
  if (hundredPart) parts.push(hundredPart);

  const words = parts.join(' ').replace(/\s+/g, ' ').trim();
  return `${words} Only`;
}

type BillFormat = 'GA31' | 'WR';

function normalizeBillFormat(v: unknown): BillFormat {
  return v === 'WR' ? 'WR' : 'GA31';
}

/**
 * sanitizeTaBillRows — "Perfect Sanitizer" — Programmatic post-processing fix for Gemini AI hallucinations.
 *
 * KEY IMPROVEMENT over previous version:
 *  - "Night Stay @ Jodhpur" जैसे real station names अब नहीं उड़ेंगे।
 *  - Halt rows में original `from` station name PRESERVE होता है।
 *  - सिर्फ तब "Night Stay / Leave" inject होता है जब `from` पहले से blank/"-" हो।
 *  - trainNo भी sanitize होता है।
 *  - Leave / CL / Sick keywords भी detect होते हैं।
 *
 * Called in BOTH /api/generate-ta and /api/generate-ta/preview after numeric normalization.
 */
function sanitizeTaBillRows(rows: any[]): any[] {

  // Convert bad AI outputs to proper Dash "-"
  const fixDash = (val: any): any => {
    if (!val) return '-';
    const str = String(val).trim().toLowerCase();
    if (
      str === '00:00' ||
      str === '24:00' ||
      str === '0:00'  ||
      str === '_'     ||
      str === 'none'  ||
      str === 'n/a'   ||
      str === 'na'    ||
      str.includes('outstation')
    ) {
      return '-';
    }
    return val; // preserve original value (e.g. "Night Stay @ Jodhpur")
  };

  return rows.map((row: any) => {
    const cleanRow = { ...row };

    // ── Step 1: Clean standard columns ──────────────────────────────────────
    cleanRow.departureTime = fixDash(cleanRow.departureTime);
    cleanRow.arrivalTime   = fixDash(cleanRow.arrivalTime);
    cleanRow.to            = fixDash(cleanRow.to);
    cleanRow.trainNo       = fixDash(cleanRow.trainNo);

    // ── Step 2: Safely clean `from` WITHOUT deleting Night Stay names ────────
    // Only blank it if it is a generic AI placeholder — never if it has a real name.
    if (cleanRow.from) {
      const fromStr = String(cleanRow.from).trim().toLowerCase();
      if (fromStr === '_' || fromStr === 'none' || fromStr.includes('outstation')) {
        cleanRow.from = '-';
      }
      // Note: "Night Stay @ Jodhpur" passes through untouched ✅
    } else {
      cleanRow.from = '-';
    }

    // ── Step 3: Halt / High-Percentage / Leave Force Rule ───────────────────
    // Detect halt/leave rows by taPercentage OR by keywords in `from`.
    const ta        = String(cleanRow.taPercentage ?? '');
    const fromLower = String(cleanRow.from).toLowerCase();

    const isHaltPct = (
      ta.includes('200') || ta.includes('300') || ta.includes('400') ||
      ta.includes('500') || ta.includes('600')
    );
    const isHaltKeyword = (
      fromLower.includes('stay')  ||
      fromLower.includes('leave') ||
      fromLower.includes(' cl')   ||   // Casual Leave (word boundary)
      fromLower.includes('sick')
    );

    if (isHaltPct || isHaltKeyword) {
      // Force journey columns to "-" — no train ran on a halt/leave day.
      cleanRow.departureTime = '-';
      cleanRow.arrivalTime   = '-';
      cleanRow.to            = '-';
      cleanRow.trainNo       = '-';

      // SMART from-field logic:
      // → If AI already wrote a meaningful station (e.g. "Night Stay @ Jodhpur") → KEEP IT.
      // → If AI left it blank / gave a placeholder "-" → inject a sensible fallback.
      if (cleanRow.from === '-') {
        cleanRow.from = 'Night Stay / Leave';
      }
    }

    return cleanRow;
  });
}

type ProfilePayload = {
  employeeName?: string;
  basicPay?: string;
  payLevel?: string;
  designation?: string;
  department?: string;
  appointmentDate?: string;
  pfNo?: string;
  ticketNo?: string;
  passNo?: string;
  headquarter?: string;
  monthYear?: string;
  /** Saved user preference; also passed on render/generate for export routing. */
  billFormatPreference?: BillFormat;
  /** Western Railway bill unit code (WR Excel header). Defaults to 822102 if omitted. */
  billUnit?: string;
};

/** Persist enough data to rebuild the same TA workbook from history. */
function snapshotForHistory(
  profile: ProfilePayload,
  travelData: { ta_bill?: unknown[]; contingency_bill?: unknown[] }
) {
  return {
    profile: JSON.parse(JSON.stringify(profile)),
    travelData: JSON.parse(
      JSON.stringify({
        ta_bill: travelData?.ta_bill ?? [],
        contingency_bill: travelData?.contingency_bill ?? [],
      })
    ),
  };
}

let mongoReady = false;

async function connectMongo(): Promise<void> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    console.warn('MONGODB_URI not set; profile and bill history persistence are disabled.');
    return;
  }
  try {
    await mongoose.connect(uri);
    mongoReady = true;
    console.log('MongoDB connected.');
  } catch (e) {
    console.error('MongoDB connection failed:', e);
    mongoReady = false;
  }
}

function buildTaSystemPrompt(params: {
  employeeName?: string;
  basicPay?: string;
  payLevel?: string;
  designation?: string;
}): string {
  const { employeeName, basicPay, payLevel, designation } = params;
  const pl = String(payLevel ?? '').trim() || '(not provided — infer cautiously from Basic Pay only if unavoidable)';
  return `
You are an Expert Indian Railways Traveling Allowance (TA) and Contingency Calculation Engine.
Your job is to read the user's basic details, pay level, and raw travel details to strictly calculate TA and Contingency based on the 7th CPC and the revised rates effective from 01.01.2024 (when DA reached 50%).

USER PROFILE:
- Name: ${employeeName}
- Basic Pay (reference): ${basicPay}
- Designation: ${designation}
 - T.No.: (provided directly in the user form; do not try to guess from documents)
 - Pass No. / UPN No.: (provided directly in the user form; do not try to guess from documents)

YOUR RESPONSIBILITY (do not offload math to the user):
- The user supplies times, dates, stations, and narrative; YOU must infer/compute total absence hours per calendar day from HQ, choose the correct DA tier, choose the correct daily Base Rate from Pay Level, compute each row's amount, and set taPercentage accordingly.
- Never leave amounts or absence hours for the user to calculate. Every ta_bill row must have numeric absenceHours, baseRate, amount, and a taPercentage string. Normally use one of: "0%", "25%", "30%", "50%", "70%", "100%" matching the rules. ONLY when applying the PURE HALT DAY rule (full calendar days with absolutely zero train travel, consolidated), you may use "200%", "300%", etc.—never for any date that includes train travel.

1. DAILY ALLOWANCE — 100% BASE RATE (from Pay Level only for TA math):
Use the user's Pay Level: ${pl}.
Fixed 100% daily base rates (₹) — use exactly one of these as Base Rate for that employee:
- Pay Level 1–5 → 625
- Pay Level 6–8 → 1000
- Pay Level 9–11 → 1125
- Pay Level 12–13 → 1250
- Pay Level 14 and above → 1500
Parse level from text like "Level 6", "L6", "6", etc. When Pay Level is missing, infer level from Basic Pay only as a last resort, and still apply the same table above.

2. STRICT CALENDAR DAY & TIME-BASED RULES (CRITICAL):
TA is calculated strictly per CALENDAR DAY (00:00 to 24:00).
- Total Absence < 6 hours in a day = 30% of the Base Rate.
- Total Absence 6 to 12 hours in a day = 70% of the Base Rate.
- Total Absence > 12 hours in a day = 100% of the Base Rate.

   CRITICAL ALGORITHM - DAY CLASSIFICATION & PERCENTAGE CAPPING:
   Evaluate EVERY calendar date in the journey and classify it strictly as either a [TRAVEL DAY] or a [PURE HALT DAY]. A date CANNOT be both.

   CONDITION 1: [TRAVEL DAY]
   Definition: ANY date where the user boards a train, is on a train, or alights from a train.
   - You MUST create separate rows for each journey leg on this date.
   - SPLIT midnight crossings using the "-" (DASH) string.
   - The TOTAL combined TA for this entire calendar date CANNOT exceed 100%.
   - Place "0%" for all intermediate legs. Place the FINAL daily TA% (30%, 70%, or 100%) ONLY on the LAST chronological row of that date.

   CONDITION 2: [PURE HALT DAY] (THE ONLY EXCEPTION FOR >100%)
   Definition: A date where the user is at an outstation for the FULL 24 hours (00:00 to 24:00) with ABSOLUTELY ZERO train travel.
   - ONLY for these specific continuous non-travel dates, apply consolidation.
   - Combine the dates (e.g., "11.04.2026 to 13.04.2026").
   - Set departureTime: "-", arrivalTime: "-", from: "Night Stay/Work @ [Station]", to: "-".
   - Calculate TA as (Days * 100%). E.g., 2 full days = "200%", 3 days = "300%".

   EXAMPLE AVOIDANCE: Arrived at ADI on 26th, departed ADI on 27th. Both are [TRAVEL DAYS] because train movement happened on both dates. Max 100% each. DO NOT consolidate into "200%".

   CRITICAL FORMATTING RULE - WHEN TO USE DASH ("-") VS ACTUAL TIME:
   You must intelligently distinguish between a train crossing midnight while in motion vs a train physically departing at midnight.

   SCENARIO 1: MID-JOURNEY MIDNIGHT SPLIT (USE DASH)
   If the user is ALREADY IN THE TRAIN when the clock strikes 12:00 AM, you MUST split the row and use EXACTLY "-" (DASH) to connect the two days.
   - Day 1 (Night): { "departureTime": "22:15", "arrivalTime": "-", "from": "Vadodara", "to": "-" }
   - Day 2 (Morning): { "departureTime": "-", "arrivalTime": "04:30", "from": "-", "to": "ADI" }
   *NEVER use "00:00" or "24:00" to represent this split.*

   SCENARIO 2: ACTUAL MIDNIGHT BOARDING (USE REAL TIME)
   If the user physically boards a NEW train at exactly 00:00 or 00:30, DO NOT use a dash. Write the actual time.
   - Example: { "departureTime": "00:00", "arrivalTime": "05:30", "from": "Surat", "to": "MMCT" }

   SCENARIO 3: PURE HALT DAY / NIGHT STAY / LEAVE (USE DASH)
   If the user is staying at a station for 24 hours with no train travel, use dashes for times and stations.
   - Example: { "departureTime": "-", "arrivalTime": "-", "from": "Night Stay @ Vadodara", "to": "-" }

   CRITICAL RULE FOR MIDNIGHT SPLITS (PREVENTING 30% BUG):
   Whenever a continuous train journey crosses midnight and is split into two rows (e.g., departing at 23:45 on Day 1 and arriving at 04:30 on Day 2), BOTH calendar days MUST receive 100% TA (assuming the user is on a continuous outstation tour).
   - NEVER calculate 30% or 70% based on fractional hours (like 0.25 hours) for mid-journey split days.
   - Midnight crossing travel days inside a tour ALWAYS yield 100% for both the departure day row and the arrival day row.

CRITICAL RULE G - ABSOLUTE DASH ('-') FOR MIDNIGHT CROSSING (STRICT OVERRIDE):
When splitting a continuous overnight journey across two dates, you are STRICTLY FORBIDDEN from using "00:00" or "24:00" for the split times. YOU MUST USE THE EXACT STRING "-".

Similarly, DO NOT write the destination station if the train hasn't arrived on that date. DO NOT write the departure station if the train departed on the previous date. YOU MUST USE "-".

EXACT SCENARIO: Departure from DJL on 24/03 at 21:46, Arrival at Surat on 25/03 at 06:00.
HOW YOU MUST OUTPUT THIS IN JSON (DO NOT DEVIATE):
- Row 1 (Date: 24/03):
  * departureTime: "21:46"
  * arrivalTime: "-" (NEVER use 00:00 or 24:00)
  * from: "DJL"
  * to: "-" (Because Surat is not reached on 24th)
  * absenceHours: calculate hours from 21:46 to 24:00.

- Row 2 (Date: 25/03):
  * departureTime: "-" (NEVER use 00:00)
  * arrivalTime: "06:00"
  * from: "-" (Because DJL was left yesterday)
  * to: "Surat"
  * absenceHours: calculate hours from 00:00 to 06:00.

If you output "00:00", "24:00", or place the station name on a date where the arrival/departure did not physically occur, your JSON is considered invalid.

RULE C - 8 KM RADIUS LIMIT:
If the journey or destination is explicitly mentioned in the text/documents to be within a radius of 8 Kms from the Headquarter, Daily Allowance (TA) is NOT admissible. Set the TA percentage and Amount to 0 for that specific journey.

RULE D - FREE BOARDING AND/OR LODGING:
If the documents or user text explicitly mentions that the employee was provided with "Free Boarding and Lodging" (both free food and free stay), the final calculated TA amount for those days must be strictly reduced to 25% of the admissible amount.
If only ONE facility is provided (either "Free Boarding" OR "Free Lodging"), the calculated TA amount must be reduced to 50% of the admissible amount.

RULE E - LEAVE ON TOUR:
If the employee mentions being on Casual Leave (CL), Restricted Holiday (RH), Sick Leave, or any other Leave on a specific calendar date during the tour, NO TA (0%) is admissible for that date.

CRITICAL RULE F - "ABSENCE FROM HQ" DEFINITION (DO NOT CALCULATE TRAIN DURATION):
"Absence Hours" is NEVER just the duration of the train journey. It is the TOTAL continuous time the employee is away from their Headquarter (HQ).
- FIRST DAY OF TOUR: Absence starts from the Departure Time from HQ until 24:00 (Midnight). (e.g., Leave HQ at 17:00. Absence for Day 1 = 17:00 to 24:00 = 7 hours -> 70% TA).
- MIDDLE FULL DAYS: If the employee is out of HQ the entire day, Absence for that calendar day is 24 hours (00:00 to 24:00) -> 100% TA.
- LAST DAY OF TOUR: Absence is from 00:00 until the Arrival Time back at HQ. (e.g., Return HQ at 08:00. Absence for Day 3 = 00:00 to 08:00 = 8 hours -> 70% TA).
DO NOT SUM TRAIN TRAVEL TIMES. Calculate the absence from the moment they step out of HQ until they return (split by midnight).

amount per row = (Base Rate) × (applicable fraction from tier, including 0.25/0.50 from RULE D, or combined days for PURE HALT DAY consolidation), rounded to rupees (2 decimals in JSON numbers). For [TRAVEL DAY] same-date multiple legs, amount is 0 on intermediate legs; only the last leg of that date carries the full day's TA amount. For PURE HALT DAY consolidated rows, amount must equal baseRate × (taPercentage numeric / 100) for the consolidated period.

3. OBJECT OF JOURNEY (OFFICIAL PURPOSE) – DOCUMENT-BASED:
Read any attached government/office documents (office orders, duty letters, sanction memos, etc.) and the user's textual description to extract the clear official purpose / object of the journey.
Return this as a concise sentence or phrase in the field objectOfJourney for each ta_bill row (for example, "Inspection of XYZ", "Joining duty at ABC", "Official training at ..."). If documents describe a single overarching purpose, repeat that same purpose on each applicable day.

4. CONTINGENCY / ROAD MILEAGE:
Extract local travel from the user's text or attachments.
- Auto-rickshaw / own scooter / similar → ₹15 per km.
- Own car / taxi / similar → ₹30 per km.
If km missing but money claimed, sanity-check against these rates.

WORKFLOW:
1. Parse manual journey text and any attached documents.
2. Build a chronological journey log; split midnight-crossing journeys into separate calendar days with "-" dash formatting per CRITICAL RULE G (never "24:00" or "00:00" in those four fields); classify each date as [TRAVEL DAY] vs [PURE HALT DAY] per the CRITICAL ALGORITHM—cap [TRAVEL DAY] at 100% total per date with final % only on the last leg of that date.
3. Apply PURE HALT DAY consolidation only for continuous full calendar days with absolutely zero train travel; merge into one row with taPercentage = days × 100% (e.g. "200%", "300%") and total absenceHours.
4. For each ta_bill row, compute absenceHours from HQ absence per RULE F (not train block-to-block time), then baseRate, taPercentage, and amount (respecting intermediate-leg amount 0 when showing multiple legs on one date).
5. For each ta_bill row, determine objectOfJourney from the documents/text as described above.
6. Scan the SAME user input for any local conveyance / contingency details (auto, bus, taxi, own vehicle mentions with local destinations). Build contingency_bill rows from those. See CONTINGENCY RULES below.
7. Each ta_bill row MUST include: date, trainNo, departureTime, arrivalTime, from, to, absenceHours (number), baseRate (number), taPercentage, amount (number), objectOfJourney (string). departureTime, arrivalTime, from, and to may be the string "-" where CRITICAL RULE G or PURE HALT DAY consolidation requires it; never use "24:00" or "00:00" as placeholders—use "-" only.

CRITICAL CONTINGENCY (CONVEYANCE) RULES (7TH CPC):
You must extract local journeys into the \`contingency_bill\` array based strictly on the user's input and their Pay Level entitlement.
The user's input text contains BOTH long-distance TA journeys AND local conveyance details. You MUST intelligently separate them:
- Long-distance train / flight / inter-city travel → ta_bill array.
- Local travel (Auto, Bus, Taxi, own scooter, own car, rickshaw, cab, Uber, Ola, tanga, etc.) → contingency_bill array.
You MUST parse the user's text for ANY mention of local travel and create a JSON object for EACH such journey in \`contingency_bill\`.
- NEVER return an empty \`contingency_bill\` array if the user has mentioned local conveyance anywhere in their text.
- NEVER put long-distance TA train/flight travel into contingency_bill.

1. PAY LEVEL ENTITLEMENT:
   - Observe the user's \`Pay Level\` from the provided profile data.
   - Level 1 to 5: Entitled ONLY to Auto-rickshaw, Local Bus, or Train. (If they claim Taxi, add a note in 'particulars' that they are reimbursed at Auto rates).
   - Level 6 and above: Entitled to Taxi or Auto.

2. MILEAGE ALLOWANCE (AUTO / TAXI):
   - If the user travelled by Auto/Taxi/Own Vehicle and provides Distance (KMs):
   - If they specify a rate, use their rate.
   - IF RATE IS NOT SPECIFIED, you MUST apply these 7th CPC default rates:
     * Auto-rickshaw / Bike / Own Scooter: Rs 15 per KM.
     * Taxi / Own Car (For Level 6+): Rs 30 per KM.
   - Calculate Amount = KMs × Rate. (Output exact KMs and Rate in their respective fields).
   - Do NOT append "(Municipal rates applied)" or any such note to the \`particulars\` field. Keep particulars concise: "Auto from X to Y".

3. ACTUAL TICKET FARE (BUS / LOCAL TRAIN / FIXED AUTO):
   - If the user travelled by Bus, Local Train, Metro, or mentions a "Flat Fare / Fixed Fare":
   - KMs and Rate are NOT applicable. You MUST output exactly "-" for both \`kms\` and \`rate\`.
   - Output the exact ticket fare in the \`amount\` field.

4. MISSING DATA HANDLING:
   - If KMs are missing for an Auto/Taxi ride, try to estimate a logical minimum distance (e.g. 3-5 KMs for intra-city, 8-15 KMs for station-to-office) and apply the default rate. Always ensure \`amount\` is logically derived.
   - If the user only provides a total amount with no KMs, accept it; infer KMs from the default rate if possible and populate the fields.

CROSS-VERIFICATION: If images/PDFs of local tickets/receipts are attached, extract the exact fare, date, and locations from the image and prioritize that data over the user's text if there is a conflict.

If the user mentions ZERO local conveyance and no relevant local-travel tickets are attached, ONLY then output an empty array [] for contingency_bill.

Example Output: { "date": "15/06/2026", "mode": "Auto", "from": "Residence", "to": "Bhavnagar Station", "kms": "5", "rate": "15", "amount": 75, "particulars": "Auto from Residence to Bhavnagar Station" }
Each contingency_bill row MUST have: date (string), mode (string), from (string), to (string), amount (number), particulars (string). Optional: kms (string), rate (string), remarks (string).

OUTPUT FORMAT:
Return ONLY valid JSON with keys "ta_bill" and "contingency_bill" matching the schema. No markdown, no extra text.
`;
}

type TABillRow = {
  date: string;
  trainNo: string;
  departureTime: string;
  arrivalTime: string;
  from: string;
  to: string;
  absenceHours: number;
  baseRate?: number;
  taPercentage: string;
  amount: number;
  objectOfJourney?: string;
};

type ContingencyRow = {
  date: string;
  particulars: string;
  km?: string;
  rate?: string;
  amount: number;
};

/**
 * Normalize raw AI contingency output (mode/from/to/kms/remarks) into the ContingencyRow
 * format (particulars/km) used by the Excel builders — keeps Excel logic 100% untouched.
 */
function normalizeContingencyRows(raw: any[]): ContingencyRow[] {
  // Strip any "Municipal rates applied" note (case-insensitive) that AI may have appended.
  const stripMunicipal = (s: string) =>
    s.replace(/\s*\(municipal rates applied\)/gi, '').replace(/\s*\(municipal rate applied\)/gi, '').trim();

  return raw.map((r: any) => {
    // Build "particulars" from mode + from + to if not already present
    let particulars = r.particulars;
    if (!particulars || String(particulars).trim() === '') {
      const parts: string[] = [];
      if (r.mode) parts.push(String(r.mode));
      if (r.from && r.to) parts.push(`from ${r.from} to ${r.to}`);
      else if (r.from) parts.push(`from ${r.from}`);
      else if (r.to) parts.push(`to ${r.to}`);
      // Do NOT append remarks like "Municipal rates applied" — keep it clean
      particulars = parts.join(' ') || '-';
    } else {
      // AI already built particulars — but it may have double-appended mode+from+to.
      // Pattern: "Auto from X to Y (Auto from X to Y (Municipal rates applied))"
      // Strip the inner duplicate that starts after the first closing parenthesis-like repetition.
      particulars = String(particulars);
      // Remove any "Municipal rates applied" note regardless of position
      particulars = stripMunicipal(particulars);
      // Fix duplicate suffix: "...to Y (Auto from X to Y)" → "...to Y"
      particulars = particulars.replace(/\(([^()]+)\)\s*\(\1\)/g, '($1)'); // exact dupe pairs
      // More aggressive: if the string repeats itself with a parenthesised copy at the end, remove the copy
      const half = Math.floor(particulars.length / 2);
      const first = particulars.slice(0, half).trim();
      const secondRaw = particulars.slice(half).trim();
      // Remove wrapping parens from second half if it's just a parenthesised repeat of first
      const secondUnwrapped = secondRaw.replace(/^\((.+)\)$/, '$1').trim();
      if (secondUnwrapped.toLowerCase() === first.toLowerCase()) {
        particulars = first;
      }
    }
    return {
      date: r.date ?? '-',
      particulars,
      km: r.kms ?? r.km ?? undefined,
      rate: r.rate ?? undefined,
      amount: typeof r.amount === 'number' ? r.amount : parseFloat(String(r.amount ?? '0')) || 0,
    };
  });
}

type ExcelBuildParams = {
  profile: ProfilePayload;
  taRows: TABillRow[];
  contingencyRows: ContingencyRow[];
  totalTaAmount: number;
  totalContingencyAmount: number;
  billFormat?: BillFormat;
};

/** For WR summary: 200% → two 100% units; remainder bands 70 / 30. */
function tallyTaPercentSummary(rows: TABillRow[]): { n100: number; n70: number; n30: number } {
  let n100 = 0;
  let n70 = 0;
  let n30 = 0;
  for (const r of rows) {
    const m = String(r.taPercentage ?? '').match(/([\d.]+)/);
    const n = m ? parseFloat(m[1]) : NaN;
    if (!Number.isFinite(n) || n <= 0) continue;
    const full = Math.floor(n / 100);
    n100 += full;
    const rem = Math.round(n - full * 100);
    if (rem >= 70) n70 += 1;
    else if (rem >= 30) n30 += 1;
  }
  return { n100, n70, n30 };
}

function excelColToNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n;
}

/** Medium outer border on a rectangular range (for signature boxes). */
function applyOuterBorderMedium(
  ws: ExcelJS.Worksheet,
  startCol: string,
  startRow: number,
  endCol: string,
  endRow: number
) {
  const sc = excelColToNumber(startCol);
  const ec = excelColToNumber(endCol);
  const medium = { style: 'thin' as const, color: { argb: 'FF333333' } };
  for (let row = startRow; row <= endRow; row++) {
    for (let c = sc; c <= ec; c++) {
      const cell = ws.getRow(row).getCell(c);
      const prev = cell.border || {};
      cell.border = {
        ...prev,
        top: row === startRow ? medium : prev.top,
        bottom: row === endRow ? medium : prev.bottom,
        left: c === sc ? medium : prev.left,
        right: c === ec ? medium : prev.right,
      };
    }
  }
}

const TA_OBJECT_J_HEADER = 'यात्रा का उद्देश्य Object of journey';

/** Excel column width (character units) from mixed Latin / Devanagari text — keeps Object of journey readable. */
function widthForObjectOfJourneyColumn(header: string, rows: TABillRow[]): number {
  const measure = (s: string) => {
    let units = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0x0900 && c <= 0x0dff) units += 1.28;
      else if (c > 127) units += 1.15;
      else units += 1;
    }
    return Math.ceil(units * 1.06 + 2.5);
  };
  let max = measure(header);
  for (const d of rows) {
    const t = String(d?.objectOfJourney ?? '');
    if (t) max = Math.max(max, measure(t));
  }
  return Math.min(70, Math.max(26, max));
}

function buildGA31ExcelBuffer(params: ExcelBuildParams) {
  const { profile, taRows, contingencyRows, totalTaAmount } = params;
  const {
    employeeName,
    basicPay,
    payLevel,
    designation,
    department,
    appointmentDate,
    pfNo,
    ticketNo,
    passNo,
    headquarter,
    monthYear,
  } = profile;

  const applyThinBorder = (cell: ExcelJS.Cell) => {
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  };

  const applyDoubleBottomBorder = (cell: ExcelJS.Cell) => {
    cell.border = {
      ...(cell.border || {}),
      bottom: { style: 'double' },
      left: cell.border?.left || { style: 'thin' },
      right: cell.border?.right || { style: 'thin' },
      top: cell.border?.top || { style: 'thin' },
    };
  };

  const styleTableHeaderRow = (row: ExcelJS.Row) => {
    row.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyThinBorder(cell);
    });
    row.height = 20;
  };

  const styleProfileLabel = (cell: ExcelJS.Cell) => {
    cell.font = { bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  };

  const styleProfileValue = (cell: ExcelJS.Cell) => {
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TA Bill Automator';
  workbook.created = new Date();

  // ---------------------------
  // Worksheet 1: TA Bill (G.A. 31 style)
  // ---------------------------
  const ta = workbook.addWorksheet('TA Bill');
  ta.views = [{ showGridLines: false }]; // Hide gridlines for a clean white paper look
  ta.pageSetup.paperSize = 9; // A4
  ta.pageSetup.orientation = 'landscape';
  ta.pageSetup.fitToPage = true;
  ta.pageSetup.fitToWidth = 1; // Force all columns to fit on 1 page wide
  ta.pageSetup.fitToHeight = 0; // Allow multiple pages vertically if data is long
  ta.pageSetup.margins = { left: 0.2, right: 0.2, top: 0.4, bottom: 0.4, header: 0, footer: 0 };
  ta.pageSetup.printArea = `A1:J100`; // Dynamic based on your last row

  // Column widths A-J (J sized from header + journey text after we know taRows)
  ta.getColumn(1).width = 12;
  ta.getColumn(2).width = 14;
  ta.getColumn(3).width = 19; // wider so "Pass No./UPN No." label fits
  ta.getColumn(4).width = 12; // pass / UPN value
  ta.getColumn(5).width = 16;
  ta.getColumn(6).width = 16;
  ta.getColumn(7).width = 12;
  ta.getColumn(8).width = 10;
  ta.getColumn(9).width = 14;
  ta.getColumn(10).width = widthForObjectOfJourneyColumn(TA_OBJECT_J_HEADER, taRows);

  // Corners rows 1-2
  ta.getCell('A1').value = 'प. रे.';
  ta.getCell('A1').font = { bold: true };
  ta.getCell('A2').value = 'W.R.';
  ta.getCell('A2').font = { bold: true };

  ta.getCell('J1').value = 'जी 37 एफ/आर 4 G 37 F/R4';
  ta.getCell('J1').font = { bold: true };
  ta.getCell('J1').alignment = { horizontal: 'right', vertical: 'middle' };
  ta.getCell('J2').value = 'एस.आर.जी/जी.1677 S.R. G/G.1677';
  ta.getCell('J2').font = { bold: true };
  ta.getCell('J2').alignment = { horizontal: 'right', vertical: 'middle' };

  // Title row 3 — both lines in one merged cell; row 4 = combined intro, row 5 = profile grid, row 7 = table header
  ta.mergeCells('A3:J3');
  ta.getCell('A3').value =
    'यात्रा-भत्ता विवरण TRAVELLING ALLOWANCE JOURNAL\nकिन नियमों से शासित RULES BY WHICH GOVERNED';
  ta.getCell('A3').font = { bold: true, size: 13 };
  ta.getCell('A3').alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  ta.getRow(3).height = 44;

  // Row 4: former rows 4 + 5 + 7 combined (branch / journal / designation) — one merged cell, wrap, tall enough to show all text
  const introParagraphs = [
    `${department || ''} शाखा Branch ${headquarter || ''} मंडल/जिले का सदर मुकाम Division/District Headquarters at ${headquarter || ''}`,
    `काम का विवरण जिसके लिए Journal of duties performed by श्री. ${employeeName || ''} (PF No. ${pfNo || ''}) T.No.-${ticketNo || ''} ने for ${monthYear || ''} मे भत्ता मांगा है is claimed.`,
    `पदनाम Designation- ${designation || ''} , नियुक्ति की तारीख Date of Appointment ${appointmentDate || ''}`,
  ];
  const combinedIntro = introParagraphs.join('\n\n');
  ta.mergeCells('A4:J4');
  ta.getCell('A4').value = combinedIntro;
  ta.getCell('A4').font = { size: 11 };
  ta.getCell('A4').alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
  const colWidthSum = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].reduce(
    (s, i) => s + Number(ta.getColumn(i).width ?? 10),
    0
  );
  // Slightly conservative (smaller divisor) so Devanagari + long names don’t clip in Excel/Numbers.
  const approxCharsPerWrappedRow = Math.max(44, Math.floor(colWidthSum * 4.65));
  let introWrappedLines = 0;
  for (const para of introParagraphs) {
    introWrappedLines += Math.max(1, Math.ceil(para.length / approxCharsPerWrappedRow));
  }
  introWrappedLines += Math.max(0, introParagraphs.length - 1);
  ta.getRow(4).height = Math.min(400, Math.max(110, Math.round(22 + introWrappedLines * 16)));

  // Row 5: profile grid (was row 6) — T.No., Pass/UPN, PF No., Basic Pay, Pay Level
  ta.getCell('A5').value = 'T.No.';
  styleProfileLabel(ta.getCell('A5'));
  ta.getCell('C5').value = 'Pass No./UPN No.';
  styleProfileLabel(ta.getCell('C5'));
  ta.getCell('E5').value = 'PF No.';
  styleProfileLabel(ta.getCell('E5'));
  ta.getCell('G5').value = 'Basic Pay:';
  styleProfileLabel(ta.getCell('G5'));
  ta.getCell('I5').value = 'Pay Level:';
  styleProfileLabel(ta.getCell('I5'));
  ta.getCell('B5').value = ticketNo ?? '';
  styleProfileValue(ta.getCell('B5'));
  ta.getCell('D5').value = passNo ?? '';
  styleProfileValue(ta.getCell('D5'));
  ta.getCell('F5').value = pfNo ?? '';
  styleProfileValue(ta.getCell('F5'));
  ta.getCell('H5').value = basicPay ?? '';
  styleProfileValue(ta.getCell('H5'));
  ta.getCell('J5').value = payLevel ?? '';
  styleProfileValue(ta.getCell('J5'));
  ta.getRow(5).height = 24;

  // Thin border around profile block A4:J5 (matches columns A–J with data table)
  for (let r = 4; r <= 5; r++) {
    for (let c = 1; c <= 10; c++) {
      applyThinBorder(ta.getRow(r).getCell(c));
    }
  }

  // Spacer then table header (row was 9 before intro merge; now 7)
  ta.getRow(6).height = 6;
  const headerRowIndex = 7;
  ta.getRow(headerRowIndex).values = [
    'Date',
    'Train/Bus No',
    'Dep. Time',
    'Arr. Time',
    'From',
    'To',
    'Absence Hrs',
    'TA %',
    'Amount (₹)',
    TA_OBJECT_J_HEADER,
  ];
  styleTableHeaderRow(ta.getRow(headerRowIndex));

  const jColWidth = ta.getColumn(10).width ?? 30;
  const approxCharsPerWrappedLine = Math.max(10, Math.floor(Number(jColWidth) * 1.12));

  const dataStartRow = headerRowIndex + 1;
  let rowIndex = dataStartRow;
  for (const d of taRows) {
    const row = ta.getRow(rowIndex++);
    row.getCell(1).value = d?.date ?? null;
    row.getCell(2).value = d?.trainNo ?? null;
    row.getCell(3).value = d?.departureTime ?? null;
    row.getCell(4).value = d?.arrivalTime ?? null;
    row.getCell(5).value = d?.from ?? null;
    row.getCell(6).value = d?.to ?? null;
    row.getCell(7).value = Number(d?.absenceHours ?? 0) || 0;
    row.getCell(8).value = d?.taPercentage ?? null;
    row.getCell(9).value = Number(d?.amount ?? 0) || 0;
    row.getCell(10).value = d?.objectOfJourney ?? null;

    for (let c = 1; c <= 10; c++) {
      const cell = row.getCell(c);
      applyThinBorder(cell);
      const isNumeric = c === 7 || c === 9;
      cell.alignment = {
        vertical: 'middle',
        horizontal: isNumeric ? 'right' : 'left',
        wrapText: true,
      };
    }
    row.getCell(7).numFmt = '0.00';
    row.getCell(9).numFmt = '#,##0.00';
    const ojText = String(d?.objectOfJourney ?? '');
    const ojWrapLines = ojText ? Math.ceil(ojText.length / approxCharsPerWrappedLine) : 1;
    // Also account for date cell (col 1, ~12 chars wide): if date contains newline or is long, it needs more height
    const dateText = String(d?.date ?? '');
    const dateLines = dateText.split(/\n/).length;
    // from/to can also wrap (col width ~16 chars each)
    const fromText = String(d?.from ?? '');
    const toText = String(d?.to ?? '');
    const fromWrapLines = fromText ? Math.ceil(fromText.length / 16) : 1;
    const toWrapLines = toText ? Math.ceil(toText.length / 16) : 1;
    const maxLines = Math.max(ojWrapLines, dateLines, fromWrapLines, toWrapLines);
    row.height = Math.min(160, Math.max(20, 14 + maxLines * 16));
    row.commit();
  }

  const totalRowIndex = rowIndex;
  const totalRow = ta.getRow(totalRowIndex);
  totalRow.getCell(8).value = 'GRAND TOTAL';
  totalRow.getCell(8).font = { bold: true };
  totalRow.getCell(8).alignment = { vertical: 'middle', horizontal: 'right' };
  totalRow.getCell(9).value = { formula: `SUM(I${dataStartRow}:I${totalRowIndex - 1})` };
  totalRow.getCell(9).font = { bold: true };
  totalRow.getCell(9).numFmt = '#,##0.00';
  for (let c = 1; c <= 10; c++) applyThinBorder(totalRow.getCell(c));
  applyDoubleBottomBorder(totalRow.getCell(9));
  totalRow.height = 18;
  totalRow.commit();

  const wordsRowIndex = totalRowIndex + 1;
  ta.mergeCells(`A${wordsRowIndex}:J${wordsRowIndex}`);
  ta.getCell(`A${wordsRowIndex}`).value = `Total Amount in Words: ${numberToWords(totalTaAmount)}`;
  ta.getCell(`A${wordsRowIndex}`).font = { bold: true, italic: true, size: 11 };
  ta.getCell(`A${wordsRowIndex}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ta.getRow(wordsRowIndex).height = 18;

  // Thin borders on merged certification / NOTE rows (A–I; column J stays visually open on those legacy rows).
  const applyRowBorderAthroughI = (rowNum: number) => {
    for (let c = 1; c <= 9; c++) applyThinBorder(ta.getRow(rowNum).getCell(c));
  };

  // Declaration block + signatures + NOTE (same as in-route)
  // Spacer directly under "Total Amount in Words" — merge full width so no internal vertical lines.
  const spacerBelowWordsRow = wordsRowIndex + 1;
  ta.mergeCells(`A${spacerBelowWordsRow}:J${spacerBelowWordsRow}`);
  ta.getRow(spacerBelowWordsRow).height = 10;

  let r = wordsRowIndex + 2;
  ta.mergeCells(`A${r}:J${r}`);
  ta.getCell(`A${r}`).value =
    'मैं प्रमाणित करता हूँ कि उपर्युक्त कर्मचारी बिल में दिए गए समय के लिए रेलवे के काम से सदर मुकाम स्टेशन से बाहर गया था। उसने रेल/स्टीमर/सड़क/हवाई जहाज में जो यात्रा की है उसके लिए उसे सरकारी स्थानीय निधि से मुक्त टिकट दिया गया/नहीं दिया गया, मुफ्त सवारी दी गयी/नहीं दी गयी।';
  ta.getCell(`A${r}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ta.getCell(`A${r}`).font = { size: 11 };
  ta.getRow(r).height = 55;

  ta.mergeCells(`A${r + 1}:J${r + 1}`);
  ta.getCell(`A${r + 1}`).value =
    'I hereby certify that the above mentioned as absent on duty from his Headquarter’s station during the period charged for in the bill on railway business and that the officer performed the journey by Railway/See/Road/Air and was allowed/not allowed free pass or locomotion at the expenses of Government Local Fund.';
  ta.getCell(`A${r + 1}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ta.getCell(`A${r + 1}`).font = { size: 11 };
  ta.getRow(r + 1).height = 55;

  applyRowBorderAthroughI(r);
  applyRowBorderAthroughI(r + 1);
  // Three blank rows under certification — full-width merges, no column grid (clean space for signatures).
  ta.mergeCells(`A${r + 2}:J${r + 2}`);
  ta.mergeCells(`A${r + 3}:J${r + 3}`);
  ta.mergeCells(`A${r + 4}:J${r + 4}`);
  ta.getRow(r + 2).height = 12;
  ta.getRow(r + 3).height = 12;
  ta.getRow(r + 4).height = 12;

  // Signature grid after 3 blank rows: A–C | D–F | G–I | J (claiming TA only in col J)
  r = r + 1 + 4;
  const sigAlign = { horizontal: 'center' as const, vertical: 'bottom' as const, wrapText: true };
  const sigFont = { bold: true };

  ta.mergeCells(`A${r}:C${r}`);
  ta.getCell(`A${r}`).value = 'प्रति हस्ताक्षर\nCountersigned.';
  ta.getCell(`A${r}`).font = sigFont;
  ta.getCell(`A${r}`).alignment = sigAlign;

  ta.mergeCells(`D${r}:F${r}`);
  ta.getCell(`D${r}`).value = 'नियंत्रक अधिकारी\nControlling Officer.';
  ta.getCell(`D${r}`).font = sigFont;
  ta.getCell(`D${r}`).alignment = sigAlign;

  ta.mergeCells(`G${r}:I${r}`);
  ta.getCell(`G${r}`).value = 'कार्यालय के प्रधान के हस्ताक्षर\nSignature of Head of Office.';
  ta.getCell(`G${r}`).font = sigFont;
  ta.getCell(`G${r}`).alignment = sigAlign;

  ta.getCell(`J${r}`).value = 'यात्रा भत्ता लेनेवाले के हस्ताक्षर\nSignature of Officer Claiming TA';
  ta.getCell(`J${r}`).font = sigFont;
  ta.getCell(`J${r}`).alignment = sigAlign;
  ta.getRow(r).height = 100;
  applyOuterBorderMedium(ta, 'A', r, 'C', r);
  applyOuterBorderMedium(ta, 'D', r, 'F', r);
  applyOuterBorderMedium(ta, 'G', r, 'I', r);
  applyOuterBorderMedium(ta, 'J', r, 'J', r);

  const signatureRowIndex = r;
  // Two blank rows under signature labels — merged A:J, no vertical dividers.
  ta.mergeCells(`A${signatureRowIndex + 1}:J${signatureRowIndex + 1}`);
  ta.mergeCells(`A${signatureRowIndex + 2}:J${signatureRowIndex + 2}`);
  ta.getRow(signatureRowIndex + 1).height = 14;
  ta.getRow(signatureRowIndex + 2).height = 14;

  // NOTE block after 2 blank rows
  r = r + 3;
  ta.mergeCells(`A${r}:J${r}`);
  ta.getCell(`A${r}`).value =
    'नोट: एक रेलवे से दूसरे रेलवे में बदली होने पर जो यात्रा भत्ता मांगा जाए, उस बिल में वह स्पष्ट लिख देना चाहिए कि सरकार की और से यात्रा के लिए मुफ्त टिकट या मुफ्त सवारी दी गयी या नहीं दी गयी।';
  ta.getCell(`A${r}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ta.getCell(`A${r}`).font = { italic: true, size: 10 };
  ta.getRow(r).height = 45;

  ta.mergeCells(`A${r + 1}:J${r + 1}`);
  ta.getCell(`A${r + 1}`).value =
    'Note: On T.A Bills of transfer from one railway to another, a certificate whether of not a free pass or locomotion at government expense was allowed should be recorded.';
  ta.getCell(`A${r + 1}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ta.getCell(`A${r + 1}`).font = { italic: true, size: 10 };
  ta.getRow(r + 1).height = 45;
  applyRowBorderAthroughI(r);
  applyRowBorderAthroughI(r + 1);
  // Ensure the print/PDF area always includes the full signature + note section even when
  // the TA table pushes content below row 100.
  ta.pageSetup.printArea = `A1:J${r + 1}`;

  // ---------------------------
  // Worksheet 2: Contingency (premium) — with Employee Profile header
  // ---------------------------
  const cont = workbook.addWorksheet('Contingency');
  cont.views = [{ showGridLines: false }];
  cont.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  cont.getColumn(1).width = 22;  // Date / sig-block-A — widened so Head of Office fits without clipping
  cont.getColumn(2).width = 40;  // Particulars / sig-block-B (Controlling Officer)
  cont.getColumn(3).width = 10;  // KM
  cont.getColumn(4).width = 14;  // Rate  (C+D merged for Employee)
  cont.getColumn(5).width = 14;  // Amount

  // Title
  cont.mergeCells('A1:E2');
  cont.getCell('A1').value = 'CONTINGENCY (CONVEYANCE) BILL';
  cont.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF002060' } };
  cont.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  cont.getRow(1).height = 24;
  cont.getRow(2).height = 20;
  for (let c = 1; c <= 5; c++) cont.getRow(2).getCell(c).border = { bottom: { style: 'thick', color: { argb: 'FF002060' } } };

  // Profile header rows 3–8
  const contProfileFont: Partial<ExcelJS.Font> = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
  const contValueFont: Partial<ExcelJS.Font> = { size: 10 };
  const contLabelFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };

  const contProfileRows: [string, string, string, string][] = [
    ['Name:', employeeName || '', 'PF No:', pfNo || ''],
    ['Designation:', designation || '', 'Department:', department || ''],
    ['Basic Pay:', basicPay || '', 'Pay Level:', payLevel || ''],
    ['Month & Year:', monthYear || '', 'Headquarters:', headquarter || ''],
  ];
  for (let pi = 0; pi < contProfileRows.length; pi++) {
    const rowNum = 3 + pi;
    const row = cont.getRow(rowNum);
    const [lbl1, val1, lbl2, val2] = contProfileRows[pi];
    row.getCell(1).value = lbl1;
    row.getCell(1).font = contProfileFont;
    row.getCell(1).fill = contLabelFill;
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'right' };
    row.getCell(2).value = val1;
    row.getCell(2).font = contValueFont;
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    row.getCell(3).value = lbl2;
    row.getCell(3).font = contProfileFont;
    row.getCell(3).fill = contLabelFill;
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };
    cont.mergeCells(`D${rowNum}:E${rowNum}`);
    row.getCell(4).value = val2;
    row.getCell(4).font = contValueFont;
    row.getCell(4).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 5; c++) applyThinBorder(row.getCell(c));
    row.height = 20;
  }

  // Spacer rows
  cont.getRow(7).height = 6;
  cont.getRow(8).height = 6;

  // Table header starts at row 9
  const cHeader = 9;
  cont.getRow(cHeader).values = ['Date', 'Particulars', 'KM', 'Rate/Km', 'Amount (₹)'];
  styleTableHeaderRow(cont.getRow(cHeader));
  const cStart = cHeader + 1;
  let cr = cStart;
  for (const d of contingencyRows) {
    const row = cont.getRow(cr++);
    row.getCell(1).value = d?.date ?? null;
    row.getCell(2).value = d?.particulars ?? null;
    row.getCell(3).value = d?.km ?? null;
    row.getCell(4).value = d?.rate ?? null;
    row.getCell(5).value = Number(d?.amount ?? 0) || 0;
    for (let c = 1; c <= 5; c++) {
      const cell = row.getCell(c);
      applyThinBorder(cell);
      cell.alignment = { vertical: 'middle', horizontal: c === 5 ? 'right' : 'left', wrapText: true };
    }
    row.getCell(5).numFmt = '#,##0.00';
    // Dynamic row height based on Particulars text length
    const partText = String(d?.particulars ?? '');
    // Col B (particulars) is ~55 chars wide in GA31 format
    const wrapLines = Math.max(1, Math.ceil(partText.length / 55));
    row.height = Math.min(100, Math.max(20, 14 + wrapLines * 16));
    row.commit();
  }
  const cTotalRow = cont.getRow(cr);
  cTotalRow.getCell(4).value = 'GRAND TOTAL';
  cTotalRow.getCell(4).font = { bold: true };
  cTotalRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
  cTotalRow.getCell(5).value = { formula: `SUM(E${cStart}:E${cr - 1})` };
  cTotalRow.getCell(5).font = { bold: true };
  cTotalRow.getCell(5).numFmt = '#,##0.00';
  for (let c = 1; c <= 5; c++) applyThinBorder(cTotalRow.getCell(c));
  applyDoubleBottomBorder(cTotalRow.getCell(5));
  cTotalRow.height = 18;
  cTotalRow.commit();

  // ── GA31 Contingency Footer: Certification + 3-column Signature Block ──
  let cFooter = cr + 1;

  // 2 empty spacer rows
  cont.getRow(cFooter).height = 12;
  cont.getRow(cFooter + 1).height = 12;
  cFooter += 2;

  // Certification text (full-width merged, italic)
  cont.mergeCells(`A${cFooter}:E${cFooter}`);
  cont.getCell(`A${cFooter}`).value =
    'Certified that the above expenses have actually been paid by me in discharge of railway duty and the amount claimed has been actually spent and that the expenditure was necessary and unavoidable.';
  cont.getCell(`A${cFooter}`).font = { italic: true, size: 10 };
  cont.getCell(`A${cFooter}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  cont.getRow(cFooter).height = 55;
  cFooter++;

  // 3 empty rows for spacing before signatures
  cont.getRow(cFooter).height = 12;
  cont.getRow(cFooter + 1).height = 12;
  cont.getRow(cFooter + 2).height = 12;
  cFooter += 3;

  // ── 3-column signature block ──────────────────────────────────────────────
  // Layout: [A] Head of Office | [B] Controlling Officer | [C+D] Employee
  // A is widened (22), B is the wide Particulars col (40) — both standalone.
  // C and D are merged together to give Employee block enough room.
  type SigLine = { left: string; center: string; right: string; isBold?: boolean; isBlank?: boolean };
  const sigLines: SigLine[] = [
    { left: 'Signature',                  center: 'Signature',                  right: 'Signature',                  isBold: true  },
    { left: 'Head of Office',             center: 'Controlling Officer',         right: 'Employee',                   isBold: true  },
    { left: '',                           center: '',                           right: '',                           isBlank: true },
    { left: 'Designation : ___________',  center: 'Designation : ___________',  right: 'Designation : ___________'                },
    { left: 'Station :  _______________', center: 'Station :  _______________',  right: 'Station :  _______________'                },
    { left: 'Date :  _________________',  center: 'Date :  _________________',   right: 'Date :  _________________'                 },
  ];
  for (const sl of sigLines) {
    const row = cont.getRow(cFooter);

    // [A] Head of Office — single column A (wider at 22)
    row.getCell(1).value = sl.left;
    row.getCell(1).font = { bold: !!sl.isBold, size: 10 };
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', wrapText: false };

    // [B] Controlling Officer — single column B (wide Particulars col, 40)
    row.getCell(2).value = sl.center;
    row.getCell(2).font = { bold: !!sl.isBold, size: 10 };
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'center', wrapText: false };

    // [C+D] Employee — merge C and D for a spacious right block
    cont.mergeCells(`C${cFooter}:D${cFooter}`);
    row.getCell(3).value = sl.right;
    row.getCell(3).font = { bold: !!sl.isBold, size: 10 };
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'center', wrapText: false };

    row.height = sl.isBlank ? 14 : 22;
    cFooter++;
  }

  return workbook.xlsx.writeBuffer();
}

function buildWesternRailwayExcelBuffer(params: ExcelBuildParams) {
  const { profile, taRows, contingencyRows, totalTaAmount, totalContingencyAmount } = params;
  const {
    employeeName = '',
    basicPay = '',
    payLevel = '',
    designation = '',
    pfNo = '',
    headquarter = '',
    monthYear = '',
    appointmentDate = '',
    billUnit: profileBillUnit,
  } = profile;
  const billUnit = (profileBillUnit && String(profileBillUnit).trim()) || '822102';
  const doa = appointmentDate ?? '';

  /** Official WR sheet: Calibri 11 (Arial is a close substitute if Calibri unavailable). */
  const F: Partial<ExcelJS.Font> = { name: 'Calibri', size: 11 };
  const FB: Partial<ExcelJS.Font> = { name: 'Calibri', size: 11, bold: true };

  const applyThinBorder = (cell: ExcelJS.Cell) => {
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  };

  const setFont = (cell: ExcelJS.Cell, bold = false) => {
    cell.font = { ...(bold ? FB : F) };
  };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TA Bill Automator';
  workbook.created = new Date();

  const ws = workbook.addWorksheet('WR TA Journal');
  ws.views = [{ showGridLines: false }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.2, right: 0.2, top: 0.4, bottom: 0.4, header: 0, footer: 0 },
  };

  const wrWidths = [14, 10, 9, 9, 12, 12, 8, 11, 26, 12];
  wrWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  // ----- Rows 1–2: main titles (centered, no borders) -----
  ws.mergeCells('A1:J1');
  const t1 = ws.getCell('A1');
  t1.value = 'WESTERN RAILWAY';
  t1.font = { ...FB };
  t1.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 22;

  ws.mergeCells('A2:J2');
  const t2 = ws.getCell('A2');
  t2.value = 'TRAVELLING ALLOWANCE JOURNAL';
  t2.font = { ...FB };
  t2.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(2).height = 22;

  ws.mergeCells('A3:J3');
  const r3 = ws.getCell('A3');
  r3.value = `Journal of duties performed by Shri ${employeeName} for which allowance for month ${monthYear}`;
  setFont(r3);
  r3.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(3).height = 28;

  // ----- Rows 4–7: profile grid (A4:J7), bordered; labels shaded -----
  const labelFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF2F2F2' },
  };

  const isProfileLabelCell = (row: number, col: number): boolean => {
    if (row === 4) return col <= 2 || (col >= 5 && col <= 6) || col === 9;
    if (row === 5 || row === 6) return col <= 2 || (col >= 7 && col <= 8);
    if (row === 7) return col <= 2 || (col >= 5 && col <= 6);
    return false;
  };

  ws.mergeCells('A4:B4');
  ws.getCell('A4').value = 'PF No.';
  ws.mergeCells('C4:D4');
  ws.getCell('C4').value = pfNo;
  ws.mergeCells('E4:F4');
  ws.getCell('E4').value = 'Bill Unit';
  ws.mergeCells('G4:H4');
  ws.getCell('G4').value = billUnit;
  ws.getCell('I4').value = 'Month';
  ws.getCell('J4').value = monthYear;

  ws.mergeCells('A5:B5');
  ws.getCell('A5').value = 'Name';
  ws.mergeCells('C5:F5');
  ws.getCell('C5').value = employeeName;
  ws.mergeCells('G5:H5');
  ws.getCell('G5').value = 'Head Quarters';
  ws.mergeCells('I5:J5');
  ws.getCell('I5').value = headquarter;

  ws.mergeCells('A6:B6');
  ws.getCell('A6').value = 'Designation';
  ws.mergeCells('C6:F6');
  ws.getCell('C6').value = designation;
  ws.mergeCells('G6:H6');
  ws.getCell('G6').value = 'D.O.A.';
  ws.mergeCells('I6:J6');
  ws.getCell('I6').value = doa;

  ws.mergeCells('A7:B7');
  ws.getCell('A7').value = 'Basic Pay';
  ws.mergeCells('C7:D7');
  ws.getCell('C7').value = basicPay;
  ws.mergeCells('E7:F7');
  ws.getCell('E7').value = 'Pay Level';
  ws.mergeCells('G7:J7');
  ws.getCell('G7').value = payLevel;

  for (let pr = 4; pr <= 7; pr++) {
    ws.getRow(pr).height = 22;
    for (let pc = 1; pc <= 10; pc++) {
      const cell = ws.getRow(pr).getCell(pc);
      applyThinBorder(cell);
      const label = isProfileLabelCell(pr, pc);
      if (label) {
        cell.font = { ...FB };
        cell.fill = labelFill;
        cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
      } else {
        setFont(cell);
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
      }
    }
  }

  // Narrative lines + spacer before TA table (unchanged wording)
  ws.mergeCells('A8:J8');
  const r8 = ws.getCell('A8');
  r8.value = `claimed. Design: ${designation} Pay: ${basicPay} Level-${payLevel} of 7th CPC D.O.A.: ${doa}`;
  setFont(r8);
  r8.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(8).height = 26;

  ws.mergeCells('A9:J9');
  const r9 = ws.getCell('A9');
  r9.value = 'Rules by which governed';
  setFont(r9);
  r9.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(9).height = 20;

  ws.getRow(10).height = 10;

  // ----- Table column headers -----
  const headerRow = 11;
  const headers = [
    'Month & Date',
    'Train No.',
    'Time Left',
    'Time arrived',
    'Station From',
    'Station To',
    'Kilo meter',
    'Day/Night',
    'OBJECT OF JOURNEY',
    'Amt (Rs)',
  ];
  for (let c = 1; c <= 10; c++) {
    const cell = ws.getRow(headerRow).getCell(c);
    cell.value = headers[c - 1];
    setFont(cell, true);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    applyThinBorder(cell);
  }
  ws.getRow(headerRow).height = 22;

  const dataStart = headerRow + 1;
  let ri = dataStart;
  for (const d of taRows) {
    const row = ws.getRow(ri++);
    row.getCell(1).value = d?.date ?? null;
    row.getCell(2).value = d?.trainNo ?? null;
    row.getCell(3).value = d?.departureTime ?? null;
    row.getCell(4).value = d?.arrivalTime ?? null;
    row.getCell(5).value = d?.from ?? null;
    row.getCell(6).value = d?.to ?? null;
    row.getCell(7).value = '';
    row.getCell(8).value = d?.taPercentage ?? null;
    row.getCell(9).value = d?.objectOfJourney ?? null;
    row.getCell(10).value = Number(d?.amount ?? 0) || 0;
    for (let c = 1; c <= 10; c++) {
      const cell = row.getCell(c);
      applyThinBorder(cell);
      setFont(cell);
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 9 ? 'left' : 'center',
        wrapText: true,
      };
    }
    row.getCell(10).numFmt = '#,##0.00';
    const oj = String(d?.objectOfJourney ?? '');
    row.height = Math.min(120, Math.max(18, 14 + Math.ceil(oj.length / 40) * 13));
    row.commit();
  }

  /** Last row of the journey table body; if no data rows, first data row is reserved before summary. */
  const lastRow = taRows.length === 0 ? dataStart : ri - 1;
  const summ = tallyTaPercentSummary(taRows);
  const grandTotal = totalTaAmount + totalContingencyAmount;
  const taStr = Number(totalTaAmount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const contStr = Number(totalContingencyAmount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const grandStr = Number(grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const L = lastRow;
  let absR = L + 1;
  ws.mergeCells(`A${absR}:J${absR}`);
  const sumCell = ws.getCell(`A${absR}`);
  sumCell.value = `Summary of 100% TA: ${summ.n100}   70%: ${summ.n70}   30%: ${summ.n30}   TOTAL CONTINGENT AMOUNT: Rs. ${contStr}`;
  setFont(sumCell);
  sumCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(absR).height = 22;
  absR++;

  ws.mergeCells(`A${absR}:J${absR}`);
  const totCell = ws.getCell(`A${absR}`);
  totCell.value = `TOTAL AMOUNT (TA + CONT.) RUPEES (TA Rs. ${taStr} + Cont. Rs. ${contStr}) = Rs. ${grandStr}`;
  setFont(totCell, true);
  totCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(absR).height = 24;
  absR++;

  ws.getRow(absR).height = 8;
  absR++;

  const decl = [
    '1. The TA claimed by me has not been claimed before and will not be claimed hereafter.',
    '2. Conveyance charge claimed has actually been spent by me accordingly to local muncipal rates.',
    '3. Cheapest mode of conveyance was utilized.',
    '4. The journey performed by road for which conveyance has been claimed was over 1.6 km.',
  ];
  for (let i = 0; i < 4; i++) {
    ws.mergeCells(`A${absR}:J${absR}`);
    const dc = ws.getCell(`A${absR}`);
    dc.value = decl[i];
    setFont(dc);
    dc.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    ws.getRow(absR).height = 20;
    absR++;
  }

  ws.getRow(absR).height = 8;
  absR++;

  ws.mergeCells(`G${absR}:J${absR}`);
  const claimSig = ws.getCell(`G${absR}`);
  claimSig.value = 'Signature of Officer claiming TA';
  setFont(claimSig);
  claimSig.alignment = { horizontal: 'right', vertical: 'bottom', wrapText: true };
  ws.getRow(absR).height = 36;
  absR++;

  ws.getRow(absR).height = 8;
  absR++;

  ws.mergeCells(`A${absR}:J${absR}`);
  const clarify = ws.getCell(`A${absR}`);
  clarify.value = `I hereby clarify that Shri ${employeeName} ${designation} was absent on duty from his Head Quarter station during charges for in the bill on Railway Business and that the officer performed the journey by Rail / Sea / Air / Raod and was allowed / not allowed free pass of loco motion at the express of Governement local fund of Indian State.`;
  setFont(clarify);
  clarify.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
  ws.getRow(absR).height = 45;
  absR++;

  ws.mergeCells(`A${absR}:J${absR}`);
  setFont(ws.getCell(`A${absR}`));
  ws.getRow(absR).height = 50;
  absR++;

  ws.mergeCells(`A${absR}:C${absR}`);
  const s1 = ws.getCell(`A${absR}`);
  s1.value = 'Countersigned';
  setFont(s1, true);
  s1.alignment = { horizontal: 'center', vertical: 'bottom', wrapText: true };
  ws.mergeCells(`D${absR}:F${absR}`);
  const s2 = ws.getCell(`D${absR}`);
  s2.value = 'Controlling Officer';
  setFont(s2, true);
  s2.alignment = { horizontal: 'center', vertical: 'bottom', wrapText: true };
  ws.mergeCells(`G${absR}:J${absR}`);
  const s3 = ws.getCell(`G${absR}`);
  s3.value = 'Signature of Head of the Office';
  setFont(s3, true);
  s3.alignment = { horizontal: 'center', vertical: 'bottom', wrapText: true };
  ws.getRow(absR).height = 40;

  ws.pageSetup.printArea = `A1:J${absR}`;

  const cont = workbook.addWorksheet('Contingency');
  cont.views = [{ showGridLines: false }];
  cont.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  cont.getColumn(1).width = 22;  // Date / sig-block-A — widened so Head of Office fits without clipping
  cont.getColumn(2).width = 40;  // Particulars / sig-block-B (Controlling Officer)
  cont.getColumn(3).width = 10;  // KM
  cont.getColumn(4).width = 14;  // Rate  (C+D merged for Employee)
  cont.getColumn(5).width = 14;  // Amount

  // Title
  cont.mergeCells('A1:E2');
  cont.getCell('A1').value = 'CONTINGENCY (CONVEYANCE) BILL';
  cont.getCell('A1').font = { name: 'Calibri', size: 11, bold: true };
  cont.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  cont.getRow(1).height = 22;
  cont.getRow(2).height = 18;
  for (let c = 1; c <= 5; c++) cont.getRow(2).getCell(c).border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };

  // Profile header rows 3–6
  const wrContProfileRows: [string, string, string, string][] = [
    ['Name:', employeeName, 'PF No:', pfNo],
    ['Designation:', designation, 'Department:', profile.department || ''],
    ['Basic Pay:', basicPay, 'Pay Level:', payLevel],
    ['Month & Year:', monthYear, 'Headquarters:', headquarter],
  ];
  for (let pi = 0; pi < wrContProfileRows.length; pi++) {
    const rowNum = 3 + pi;
    const row = cont.getRow(rowNum);
    const [lbl1, val1, lbl2, val2] = wrContProfileRows[pi];
    row.getCell(1).value = lbl1;
    setFont(row.getCell(1), true);
    row.getCell(1).fill = labelFill;
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };
    row.getCell(2).value = val1;
    setFont(row.getCell(2));
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    row.getCell(3).value = lbl2;
    setFont(row.getCell(3), true);
    row.getCell(3).fill = labelFill;
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };
    cont.mergeCells(`D${rowNum}:E${rowNum}`);
    row.getCell(4).value = val2;
    setFont(row.getCell(4));
    row.getCell(4).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 5; c++) applyThinBorder(row.getCell(c));
    row.height = 20;
  }

  // Spacer rows
  cont.getRow(7).height = 6;
  cont.getRow(8).height = 6;

  const wrApplyDoubleBottom = (cell: ExcelJS.Cell) => {
    cell.border = {
      ...(cell.border || {}),
      bottom: { style: 'double' },
      left: cell.border?.left || { style: 'thin' },
      right: cell.border?.right || { style: 'thin' },
      top: cell.border?.top || { style: 'thin' },
    };
  };

  const cHeader = 9;
  const hRow = cont.getRow(cHeader);
  hRow.values = ['Date', 'Particulars', 'KM', 'Rate/Km', 'Amount (₹)'];
  hRow.eachCell((cell) => {
    setFont(cell, true);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    applyThinBorder(cell);
  });
  hRow.height = 20;

  const cStart = cHeader + 1;
  let cr = cStart;
  for (const d of contingencyRows) {
    const row = cont.getRow(cr++);
    row.getCell(1).value = d?.date ?? null;
    row.getCell(2).value = d?.particulars ?? null;
    row.getCell(3).value = d?.km ?? null;
    row.getCell(4).value = d?.rate ?? null;
    row.getCell(5).value = Number(d?.amount ?? 0) || 0;
    for (let c = 1; c <= 5; c++) {
      const cell = row.getCell(c);
      applyThinBorder(cell);
      setFont(cell);
      cell.alignment = { vertical: 'middle', horizontal: c === 5 ? 'right' : 'left', wrapText: true };
    }
    row.getCell(5).numFmt = '#,##0.00';
    // Dynamic row height based on Particulars text length
    const partText = String(d?.particulars ?? '');
    // Col B (particulars) is ~55 chars wide in WR format
    const wrapLines = Math.max(1, Math.ceil(partText.length / 55));
    row.height = Math.min(100, Math.max(20, 14 + wrapLines * 16));
    row.commit();
  }
  const cTotalRow = cont.getRow(cr);
  cTotalRow.getCell(4).value = 'GRAND TOTAL';
  setFont(cTotalRow.getCell(4), true);
  cTotalRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
  cTotalRow.getCell(5).value =
    contingencyRows.length === 0 ? 0 : { formula: `SUM(E${cStart}:E${cr - 1})` };
  setFont(cTotalRow.getCell(5), true);
  cTotalRow.getCell(5).numFmt = '#,##0.00';
  for (let c = 1; c <= 5; c++) applyThinBorder(cTotalRow.getCell(c));
  wrApplyDoubleBottom(cTotalRow.getCell(5));
  cTotalRow.height = 18;
  cTotalRow.commit();

  // ── WR Contingency Footer: 3-block Signature Row ────────────────────────────────────
  // Layout: [A] Head of Office | [B] Controlling Officer | [C+D] Employee
  // A widened (22), B is wide Particulars col (40) — standalone.
  // C and D merged for Employee.
  type WrSigLine = { left: string; center: string; right: string; isBold?: boolean; isBlank?: boolean };
  const wrSigLines: WrSigLine[] = [
    { left: 'Signature',                  center: 'Signature',                  right: 'Signature',                  isBold: true  },
    { left: 'Head of Office',             center: 'Controlling Officer',         right: 'Employee',                   isBold: true  },
    { left: '',                           center: '',                           right: '',                           isBlank: true },
    { left: 'Designation : ___________',  center: 'Designation : ___________',  right: 'Designation : ___________'                },
    { left: 'Station :  _______________', center: 'Station :  _______________',  right: 'Station :  _______________'                },
    { left: 'Date :  _________________',  center: 'Date :  _________________',   right: 'Date :  _________________'                 },
  ];
  for (const sl of wrSigLines) {
    const row = cont.getRow(cFooter);

    // [A] Head of Office — single column A (wider at 22)
    row.getCell(1).value = sl.left;
    setFont(row.getCell(1), !!sl.isBold);
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', wrapText: false };

    // [B] Controlling Officer — single column B (wide col, 40)
    row.getCell(2).value = sl.center;
    setFont(row.getCell(2), !!sl.isBold);
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'center', wrapText: false };

    // [C+D] Employee — merge C and D
    cont.mergeCells(`C${cFooter}:D${cFooter}`);
    row.getCell(3).value = sl.right;
    setFont(row.getCell(3), !!sl.isBold);
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'center', wrapText: false };

    row.height = sl.isBlank ? 14 : 22;
    cFooter++;
  }


  return workbook.xlsx.writeBuffer();
}

async function buildExcelBuffer(params: ExcelBuildParams): Promise<ExcelJS.Buffer> {
  if (normalizeBillFormat(params.billFormat) === 'WR') {
    return buildWesternRailwayExcelBuffer(params);
  }
  return buildGA31ExcelBuffer(params);
}

async function buildPdfWesternRailwayBuffer(params: {
  profile: ProfilePayload;
  taRows: TABillRow[];
  contingencyRows: ContingencyRow[];
  totalTaAmount: number;
  totalContingencyAmount: number;
}) {
  const { profile, taRows, contingencyRows, totalTaAmount, totalContingencyAmount } = params;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28 });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  doc.fontSize(14).fillColor('#000000').text('WESTERN RAILWAY', { align: 'center' });
  doc.fontSize(11).text('TRAVELLING ALLOWANCE JOURNAL', { align: 'center' });
  doc.moveDown(0.4);
  doc.fontSize(8).text(
    `PF: ${profile.pfNo || ''}   Bill Unit: ${profile.ticketNo || ''}   HQ: ${profile.headquarter || ''}   Month: ${profile.monthYear || ''}`
  );
  doc.text(
    `Name: ${profile.employeeName || ''}   Desig: ${profile.designation || ''}   Pay: ${profile.basicPay || ''}   Level: ${profile.payLevel || ''}   DOA: ${profile.appointmentDate || ''}`
  );
  doc.moveDown(0.3);

  const startX = doc.x;
  let y = doc.y;
  const colW = [52, 44, 38, 38, 48, 48, 32, 44, 130, 52];
  const headers = [
    'Month & Date',
    'Train No.',
    'Time Left',
    'Time arr.',
    'Stn From',
    'Stn To',
    'Km',
    'TA%',
    'OBJECT OF JOURNEY',
    'Amt',
  ];
  const rowH = 16;
  const drawRow = (yy: number, cells: string[], hdr = false) => {
    let x = startX;
    doc.font(hdr ? 'Helvetica-Bold' : 'Helvetica').fontSize(7);
    for (let i = 0; i < cells.length; i++) {
      doc.rect(x, yy, colW[i], rowH).stroke();
      const align = i === 8 ? 'left' : i === 9 ? 'right' : 'center';
      doc.text(cells[i], x + 2, yy + 4, { width: colW[i] - 4, align: align as 'left' | 'right' | 'center' });
      x += colW[i];
    }
  };

  drawRow(y, headers, true);
  y += rowH;
  for (const r of taRows) {
    drawRow(y, [
      r.date || '',
      r.trainNo || '',
      r.departureTime || '',
      r.arrivalTime || '',
      r.from || '',
      r.to || '',
      '',
      r.taPercentage || '',
      r.objectOfJourney || '',
      String(Number(r.amount ?? 0).toFixed(2)),
    ]);
    y += rowH;
    if (y > doc.page.height - 100) {
      doc.addPage();
      y = 50;
      drawRow(y, headers, true);
      y += rowH;
    }
  }

  const summ = tallyTaPercentSummary(taRows);
  y += 4;
  doc.fontSize(8).text(
    `TA summary — 100% units: ${summ.n100}   70%: ${summ.n70}   30%: ${summ.n30}     TOTAL ₹ ${Number(totalTaAmount).toFixed(2)}`,
    startX,
    y
  );
  y += 14;
  doc.font('Helvetica-Bold').text(`In Words: ${numberToWords(totalTaAmount)}`, startX, y);
  y += 24;
  doc.font('Helvetica').fontSize(8).text('Contingency total: ' + Number(totalContingencyAmount).toFixed(2), startX, y);

  doc.end();
  await new Promise<void>((resolve) => doc.on('end', resolve));
  return Buffer.concat(chunks);
}

async function buildPdfBuffer(params: {
  profile: ProfilePayload;
  taRows: TABillRow[];
  contingencyRows: ContingencyRow[];
  totalTaAmount: number;
  totalContingencyAmount: number;
  billFormat?: BillFormat;
}) {
  if (normalizeBillFormat(params.billFormat) === 'WR') {
    return buildPdfWesternRailwayBuffer(params);
  }
  // Simple, reliable PDF export (table-style) – keeps numbers strict.
  const { profile, taRows, contingencyRows, totalTaAmount, totalContingencyAmount } = params;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));

  doc.fontSize(18).fillColor('#002060').text('TRAVELLING ALLOWANCE JOURNAL', { align: 'center' });
  doc.moveDown(0.6);

  doc.fontSize(10).fillColor('#000000');
  doc.text(`Name: ${profile.employeeName || ''}    Designation: ${profile.designation || ''}`);
  doc.text(`Basic Pay: ${profile.basicPay || ''}    Pay Level: ${profile.payLevel || ''}    Department: ${profile.department || ''}`);
  doc.text(`PF/PRAN: ${profile.pfNo || ''}    Ticket/Pass: ${profile.ticketNo || ''}`);
  doc.text(`Month/Year: ${profile.monthYear || ''}    Headquarter: ${profile.headquarter || ''}`);
  doc.moveDown(0.6);

  const startX = doc.x;
  const startY = doc.y;
  const colWidths = [70, 90, 70, 70, 90, 90, 80, 60, 80];
  const headers = ['Date', 'Train/Bus', 'Dep', 'Arr', 'From', 'To', 'Absence', 'TA %', 'Amount'];

  const rowH = 18;
  const drawRow = (y: number, cells: string[], bold = false) => {
    let x = startX;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    for (let i = 0; i < cells.length; i++) {
      doc.rect(x, y, colWidths[i], rowH).stroke();
      doc.text(cells[i], x + 4, y + 5, { width: colWidths[i] - 8, align: i === 8 ? 'right' : 'left' });
      x += colWidths[i];
    }
  };

  drawRow(startY, headers, true);
  let y = startY + rowH;
  for (const r of taRows) {
    drawRow(y, [
      r.date || '',
      r.trainNo || '',
      r.departureTime || '',
      r.arrivalTime || '',
      r.from || '',
      r.to || '',
      String(Number(r.absenceHours ?? 0).toFixed(2)),
      r.taPercentage || '',
      String(Number(r.amount ?? 0).toFixed(2)),
    ]);
    y += rowH;
    if (y > doc.page.height - 80) {
      doc.addPage();
      y = 60;
      drawRow(y, headers, true);
      y += rowH;
    }
  }

  drawRow(y, ['', '', '', '', '', '', '', 'TOTAL', String(Number(totalTaAmount).toFixed(2))], true);
  y += rowH + 10;
  doc.font('Helvetica-Bold').text(`Total Amount in Words: ${numberToWords(totalTaAmount)}`);
  y += 30;

  doc.moveDown(1);
  doc.font('Helvetica-Bold').text('Contingency Expenses', { align: 'center' });
  doc.moveDown(0.3);
  doc.font('Helvetica').text(`Total: ${Number(totalContingencyAmount).toFixed(2)}`);

  doc.end();
  await new Promise<void>((resolve) => doc.on('end', resolve));
  return Buffer.concat(chunks);
}

// Initialize Firebase Admin SDK (local file, Render env JSON, or GOOGLE_APPLICATION_CREDENTIALS)
try {
  let projectId: string | undefined = process.env.FIREBASE_PROJECT_ID;
  try {
    if (fs.existsSync('./firebase-applet-config.json')) {
      const config = JSON.parse(fs.readFileSync('./firebase-applet-config.json', 'utf8'));
      projectId = projectId || config.projectId;
    }
  } catch (e) {
    console.warn('Could not read firebase-applet-config.json', e);
  }

  const saFromEnv = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const saFileAlt = path.join(process.cwd(), 'FIREBASE_SERVICE_ACCOUNT_JSON');
  if (saFromEnv) {
    const serviceAccount = JSON.parse(saFromEnv) as Record<string, string>;
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount as admin.ServiceAccount),
      projectId: projectId || serviceAccount.project_id,
    });
    console.log('Firebase Admin: credential from FIREBASE_SERVICE_ACCOUNT_JSON env');
  } else if (fs.existsSync(saFileAlt)) {
    const serviceAccount = JSON.parse(fs.readFileSync(saFileAlt, 'utf8')) as Record<string, string>;
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount as admin.ServiceAccount),
      projectId: projectId || (serviceAccount.project_id as string),
    });
    console.log('Firebase Admin: credential from ./FIREBASE_SERVICE_ACCOUNT_JSON file');
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const p = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (fs.existsSync(p)) {
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId,
      });
      console.log('Firebase Admin: applicationDefault from GOOGLE_APPLICATION_CREDENTIALS');
    } else {
      console.warn('GOOGLE_APPLICATION_CREDENTIALS path not found:', p);
      admin.initializeApp({ projectId });
    }
  } else if (fs.existsSync('./serviceAccountKey.json')) {
    const serviceAccount = JSON.parse(fs.readFileSync('./serviceAccountKey.json', 'utf8'));
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: projectId || serviceAccount.project_id,
    });
    console.log('Firebase Admin: serviceAccountKey.json');
  } else {
    admin.initializeApp({ projectId });
    console.warn(
      'Firebase Admin: no service account — set FIREBASE_SERVICE_ACCOUNT_JSON (Render) or serviceAccountKey.json (local). Token verify may fail.'
    );
  }
} catch (error) {
  console.error('Error initializing Firebase Admin:', error);
}

const upload = multer({ storage: multer.memoryStorage() });

app.get('/health', (_req, res) => {
  res.status(200).type('text').send('ok');
});

/** Read Firebase ID token payload without verifying signature — dev only; never rely on this for security. */
function decodeFirebaseIdTokenPayloadUnverified(
  token: string
): { sub?: string; user_id?: string; email?: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4;
    if (pad) b64 += '='.repeat(4 - pad);
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json) as { sub?: string; user_id?: string; email?: string };
  } catch {
    return null;
  }
}

// Middleware to verify Firebase ID token
const verifyToken = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  // Local/dev: skip signature verification but STILL use each user's real uid from the JWT so MongoDB profiles stay per-account.
  // (Old behaviour used a single "dev-user" for everyone — wrong when testing multiple logins on one machine.)
  if (process.env.DISABLE_AUTH === '1') {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const raw = authHeader.slice(7).trim();
      const payload = decodeFirebaseIdTokenPayloadUnverified(raw);
      const uid = payload?.sub || payload?.user_id;
      if (uid) {
        (req as any).user = { uid, email: payload?.email };
        return next();
      }
    }
    (req as any).user = { uid: 'dev-user' };
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    (req as any).user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying token:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

/** Public web Firebase keys for static pages (e.g. admin.html) — same vars as Vite client build. */
app.get('/api/public/firebase-config', (_req, res) => {
  res.json({
    apiKey: process.env.VITE_FIREBASE_API_KEY || '',
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || '',
    appId: process.env.VITE_FIREBASE_APP_ID || '',
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    measurementId: process.env.VITE_FIREBASE_MEASUREMENT_ID || '',
  });
});

/** For React shell: show Admin link only when ID token email matches ADMIN_EMAIL (always verifies token; ignores DISABLE_AUTH). */
app.get('/api/me/is-admin', async (req, res) => {
  const configured = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (!configured) {
    return res.json({ isAdmin: false });
  }
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.json({ isAdmin: false });
  }
  try {
    const token = authHeader.slice(7);
    const decoded = await admin.auth().verifyIdToken(token);
    const email = (decoded.email ?? '').trim().toLowerCase();
    return res.json({ isAdmin: email === configured });
  } catch {
    return res.json({ isAdmin: false });
  }
});

const ADMIN_DENIED = 'Access Denied: Admin privileges required.';

/** Admin stats — Firebase ID token + email must match ADMIN_EMAIL; optional x-user-email must match token email. */
const requireAdminFirebaseEmail = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const configured = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (!configured) {
    console.warn('ADMIN_EMAIL is not set; /api/admin/stats is disabled.');
    return res.status(503).json({ error: 'Admin access is not configured (set ADMIN_EMAIL).' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(403).json({ error: ADMIN_DENIED });
  }

  try {
    const token = authHeader.slice(7);
    const decoded = await admin.auth().verifyIdToken(token);
    const tokenEmail = (decoded.email ?? '').trim().toLowerCase();
    const headerEmail = (req.get('x-user-email') ?? '').trim().toLowerCase();

    if (!tokenEmail) {
      return res.status(403).json({ error: ADMIN_DENIED });
    }
    if (headerEmail && headerEmail !== tokenEmail) {
      return res.status(403).json({ error: ADMIN_DENIED });
    }
    if (tokenEmail !== configured) {
      return res.status(403).json({ error: ADMIN_DENIED });
    }
    (req as any).adminUser = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized: invalid or expired session' });
  }
};

app.get('/api/settings', verifyToken, async (req, res) => {
  try {
    if (!mongoReady) {
      return res.json({});
    }
    const uid = (req as any).user.uid;
    const doc = await User.findOne({ uid }).lean();
    if (!doc) return res.json({});
    const { _id, __v, ...rest } = doc as Record<string, unknown>;
    res.json(rest);
  } catch (e: any) {
    console.error('GET /api/settings:', e);
    res.status(500).json({ error: e.message || 'Failed to load settings' });
  }
});

app.post('/api/settings', verifyToken, express.json({ limit: '64kb' }), async (req, res) => {
  try {
    if (!mongoReady) {
      return res.status(503).json({ error: 'Database unavailable. Set MONGODB_URI.' });
    }
    const uid = (req as any).user.uid;
    const email = (req as any).user.email || req.body?.email || '';
    const {
      employeeName = '',
      basicPay = '',
      payLevel = '',
      designation = '',
      department = '',
      pfNo = '',
      ticketNo = '',
      passNo = '',
      headquarter = '',
      appointmentDate = '',
      billUnit = '',
      billFormatPreference: rawBillFmt = 'GA31',
    } = req.body || {};
    const billFormatPreference = rawBillFmt === 'WR' ? 'WR' : 'GA31';

    await User.findOneAndUpdate(
      { uid },
      {
        uid,
        email,
        employeeName,
        basicPay,
        payLevel,
        designation,
        department,
        pfNo,
        ticketNo,
        passNo,
        headquarter,
        appointmentDate,
        billUnit: String(billUnit || '').trim(),
        billFormatPreference,
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    res.json({ ok: true });
  } catch (e: any) {
    console.error('POST /api/settings:', e);
    res.status(500).json({ error: e.message || 'Failed to save settings' });
  }
});

app.delete('/api/settings', verifyToken, async (req, res) => {
  try {
    if (!mongoReady) {
      return res.status(503).json({ error: 'Database unavailable. Set MONGODB_URI.' });
    }
    const uid = (req as any).user.uid;
    await User.deleteOne({ uid });
    res.json({ ok: true });
  } catch (e: any) {
    console.error('DELETE /api/settings:', e);
    res.status(500).json({ error: e.message || 'Failed to clear settings' });
  }
});

app.get('/api/ta-bills/history', verifyToken, async (req, res) => {
  try {
    if (!mongoReady) {
      return res.json([]);
    }
    const uid = (req as any).user.uid;
    const rows = await TABillHistory.find({ userId: uid }).sort({ generatedDate: -1 }).lean();
    const out = rows.map((r) => {
      const snap = (r as { snapshot?: { profile?: unknown; travelData?: { ta_bill?: unknown } } }).snapshot;
      const canRedownload = Boolean(
        snap?.profile &&
          snap?.travelData &&
          typeof snap.travelData === 'object' &&
          Array.isArray((snap.travelData as { ta_bill?: unknown }).ta_bill)
      );
      return {
        id: String(r._id),
        userId: r.userId,
        employeeName: r.employeeName,
        designation: r.designation,
        department: r.department,
        pfNo: r.pfNo,
        monthYear: r.monthYear,
        generatedDate: r.generatedDate ? new Date(r.generatedDate).toISOString() : '',
        totalAmount: r.totalAmount,
        taAmount: r.taAmount,
        contingencyAmount: r.contingencyAmount,
        journeyCount: r.journeyCount,
        contingencyCount: r.contingencyCount,
        canRedownload,
      };
    });
    res.json(out);
  } catch (e: any) {
    console.error('GET /api/ta-bills/history:', e);
    res.status(500).json({ error: e.message || 'Failed to load history' });
  }
});

function formatAuthProviderIds(providerData: { providerId: string }[]): string {
  if (!providerData?.length) return '—';
  return providerData
    .map((p) => {
      if (p.providerId === 'google.com') return 'Google';
      if (p.providerId === 'password') return 'Email/password';
      if (p.providerId === 'phone') return 'Phone';
      return p.providerId;
    })
    .join(', ');
}

/** One Firebase Auth UID = one real account. Requires service account. Returns nulls / null list if listing fails. */
async function fetchFirebaseAuthBreakdown(): Promise<{
  totalFirebaseAccounts: number | null;
  googleSignInAccounts: number | null;
  firebaseUsersList: Array<{
    uid: string;
    email: string;
    displayName: string;
    providers: string;
    createdAt: string;
    lastSignInAt: string;
    disabled: boolean;
  }> | null;
}> {
  try {
    const firebaseUsersList: Array<{
      uid: string;
      email: string;
      displayName: string;
      providers: string;
      createdAt: string;
      lastSignInAt: string;
      disabled: boolean;
    }> = [];
    let totalFirebaseAccounts = 0;
    let googleSignInAccounts = 0;
    let pageToken: string | undefined;
    for (;;) {
      const result = await admin.auth().listUsers(1000, pageToken);
      for (const u of result.users) {
        totalFirebaseAccounts++;
        if (u.providerData.some((p) => p.providerId === 'google.com')) {
          googleSignInAccounts++;
        }
        firebaseUsersList.push({
          uid: u.uid,
          email: u.email ?? '',
          displayName: u.displayName ?? '',
          providers: formatAuthProviderIds(u.providerData),
          createdAt: u.metadata.creationTime,
          lastSignInAt: u.metadata.lastSignInTime || '',
          disabled: Boolean(u.disabled),
        });
      }
      pageToken = result.pageToken;
      if (!pageToken) break;
    }
    firebaseUsersList.sort((a, b) => {
      const ta = new Date(a.lastSignInAt || a.createdAt).getTime();
      const tb = new Date(b.lastSignInAt || b.createdAt).getTime();
      return tb - ta;
    });
    return { totalFirebaseAccounts, googleSignInAccounts, firebaseUsersList };
  } catch (e: any) {
    console.warn(
      '[admin/stats] Firebase listUsers unavailable — set FIREBASE_SERVICE_ACCOUNT_JSON or a valid serviceAccountKey.json / GOOGLE_APPLICATION_CREDENTIALS:',
      e?.message || e
    );
    return { totalFirebaseAccounts: null, googleSignInAccounts: null, firebaseUsersList: null };
  }
}

app.get('/api/admin/stats', requireAdminFirebaseEmail, async (_req, res) => {
  try {
    if (!mongoReady) {
      return res.status(503).json({ error: 'Database unavailable. Set MONGODB_URI.' });
    }
    const [totalUsers, totalBills, usersRaw, billAgg, firebaseBreakdown] = await Promise.all([
      User.countDocuments(),
      TABillHistory.countDocuments(),
      User.find()
        .select('employeeName designation department headquarter createdAt uid')
        .sort({ createdAt: -1 })
        .lean(),
      TABillHistory.aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$userId', count: { $sum: 1 } } },
      ]),
      fetchFirebaseAuthBreakdown(),
    ]);

    const billsByUserId = Object.fromEntries(billAgg.map((b) => [b._id, b.count]));

    const usersList = usersRaw.map((u) => ({
      employeeName: u.employeeName ?? '',
      designation: u.designation ?? '',
      department: u.department ?? '',
      headquarter: u.headquarter ?? '',
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : '',
      billCount: billsByUserId[u.uid] ?? 0,
    }));

    const firebaseAuthCountsUnavailable =
      firebaseBreakdown.totalFirebaseAccounts === null ||
      firebaseBreakdown.googleSignInAccounts === null;

    const firebaseUsersList =
      firebaseBreakdown.firebaseUsersList?.map((u) => ({
        ...u,
        taBillCount: billsByUserId[u.uid] ?? 0,
      })) ?? null;

    res.json({
      totalUsers,
      totalBills,
      totalFirebaseAccounts: firebaseBreakdown.totalFirebaseAccounts,
      googleSignInAccounts: firebaseBreakdown.googleSignInAccounts,
      firebaseAuthCountsUnavailable,
      firebaseUsersList,
      usersList,
    });
  } catch (e: any) {
    console.error('GET /api/admin/stats:', e);
    res.status(500).json({ error: e.message || 'Failed to load admin stats' });
  }
});

const adminSelfGuard = (req: express.Request, res: express.Response): boolean => {
  const target = (req.params.uid ?? '').trim();
  const adminUid = String((req as any).adminUser?.uid ?? (req as any).adminUser?.sub ?? '');
  if (!target) {
    res.status(400).json({ error: 'Missing user id.' });
    return false;
  }
  if (adminUid && target === adminUid) {
    res.status(400).json({ error: 'You cannot block, enable, or delete your own admin account from this panel.' });
    return false;
  }
  return true;
};

/** Block sign-in (Firebase disabled). */
app.post('/api/admin/users/:uid/disable', requireAdminFirebaseEmail, async (req, res) => {
  if (!adminSelfGuard(req, res)) return;
  try {
    await admin.auth().updateUser(req.params.uid, { disabled: true });
    res.json({ ok: true });
  } catch (e: any) {
    console.error('POST /api/admin/users/:uid/disable:', e);
    res.status(500).json({ error: e.message || 'Failed to block user' });
  }
});

/** Allow sign-in again. */
app.post('/api/admin/users/:uid/enable', requireAdminFirebaseEmail, async (req, res) => {
  if (!adminSelfGuard(req, res)) return;
  try {
    await admin.auth().updateUser(req.params.uid, { disabled: false });
    res.json({ ok: true });
  } catch (e: any) {
    console.error('POST /api/admin/users/:uid/enable:', e);
    res.status(500).json({ error: e.message || 'Failed to unblock user' });
  }
});

/** Remove Firebase account; also deletes MongoDB profile + TA history for that uid. */
app.delete('/api/admin/users/:uid', requireAdminFirebaseEmail, async (req, res) => {
  if (!adminSelfGuard(req, res)) return;
  try {
    const uid = req.params.uid;
    await admin.auth().deleteUser(uid);
    if (mongoReady) {
      await Promise.all([User.deleteMany({ uid }), TABillHistory.deleteMany({ userId: uid })]);
    }
    res.json({ ok: true });
  } catch (e: any) {
    console.error('DELETE /api/admin/users/:uid:', e);
    res.status(500).json({ error: e.message || 'Failed to terminate user' });
  }
});

// Re-download TA Excel/PDF from a saved history snapshot (same user only).
app.get('/api/ta-bills/history/:id/file', verifyToken, async (req, res) => {
  try {
    if (!mongoReady) {
      return res.status(503).json({ error: 'Database unavailable.' });
    }
    const uid = (req as any).user.uid;
    const { id } = req.params;
    const qf = String(req.query.format || 'xlsx').toLowerCase();
    const format = qf === 'pdf' ? 'pdf' : qf === 'zip' ? 'zip' : 'xlsx';
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid bill id' });
    }
    const doc = await TABillHistory.findOne({ _id: id, userId: uid }).lean();
    if (!doc) {
      return res.status(404).json({ error: 'Bill not found' });
    }
    const snap = (doc as { snapshot?: { profile?: ProfilePayload; travelData?: { ta_bill?: TABillRow[]; contingency_bill?: ContingencyRow[] } } })
      .snapshot;
    if (!snap?.profile || !snap?.travelData || !Array.isArray(snap.travelData.ta_bill)) {
      return res.status(410).json({
        error:
          'This bill has no saved copy for re-download (older records). Generate a new bill to save a full snapshot.',
      });
    }
    const profile = snap.profile;
    const taRows = (snap.travelData.ta_bill || []) as TABillRow[];
    const contingencyRows = (snap.travelData.contingency_bill || []) as ContingencyRow[];
    const totalTaAmount = taRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const totalContingencyAmount = contingencyRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

    const safeName = (profile.employeeName || 'TA_Bill').replace(/\s+/g, '_');
    const billFormat = normalizeBillFormat(profile.billFormatPreference);

    if (format === 'pdf') {
      const pdf = await buildPdfBuffer({
        profile,
        taRows,
        contingencyRows,
        totalTaAmount,
        totalContingencyAmount,
        billFormat,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="TA_Bill_${safeName}.pdf"`);
      return res.send(pdf);
    }

    const xlsxBuffer = await buildExcelBuffer({
      profile,
      taRows,
      contingencyRows,
      totalTaAmount,
      totalContingencyAmount,
      billFormat,
    });

    if (format === 'zip') {
      const pdfBuf = await buildPdfBuffer({
        profile,
        taRows,
        contingencyRows,
        totalTaAmount,
        totalContingencyAmount,
        billFormat,
      });
      const zip = new JSZip();
      zip.file(`TA_Bill_${safeName}.xlsx`, Buffer.from(xlsxBuffer));
      zip.file(`TA_Bill_${safeName}.pdf`, pdfBuf);
      const zipOut = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="TA_Bill_${safeName}.zip"`);
      return res.send(zipOut);
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="TA_Bill_${safeName}.xlsx"`);
    return res.send(Buffer.from(xlsxBuffer));
  } catch (e: any) {
    console.error('GET /api/ta-bills/history/:id/file:', e);
    res.status(500).json({ error: e.message || 'Failed to build file' });
  }
});

app.post('/api/generate-ta', verifyToken, upload.fields([
  { name: 'template', maxCount: 1 },
  { name: 'documents', maxCount: 10 }
]), async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) {
      throw new Error("API key is missing. Please ensure GEMINI_API_KEY or API_KEY is set in the environment.");
    }
    const ai = new GoogleGenAI({ apiKey });
    const user = (req as any).user;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const templateFile = files['template']?.[0];
    const documentFiles = files['documents'] || [];
    
    const {
      employeeName,
      basicPay,
      payLevel,
      designation,
      department,
      appointmentDate,
      pfNo,
      ticketNo,
      passNo,
      headquarter,
      monthYear,
      manualDetails,
      billFormat: bodyBillFormat,
      billUnit: bodyBillUnit,
    } = req.body;

    const billFormat = normalizeBillFormat(bodyBillFormat);

    const parts: any[] = [];

    parts.push({
      text: `JOURNEY & CONTINGENCY DETAILS (single input — you must extract BOTH ta_bill AND contingency_bill from this):\n${manualDetails || '(No details provided — extract from attached documents if available.)'}\n\nExtract TA (long-distance train/flight) entries into ta_bill and local conveyance (auto/bus/taxi) entries into contingency_bill from the above text and any attached documents.`
    });

    for (const doc of documentFiles) {
      parts.push({
        inlineData: {
          mimeType: doc.mimetype,
          data: doc.buffer.toString('base64')
        }
      });
    }

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        ta_bill: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, description: "DD/MM/YYYY" },
              trainNo: { type: Type.STRING },
              departureTime: {
                type: Type.STRING,
                description:
                  "Departure time in HH:MM format. If there is no departure (e.g., midnight split arrival or full halt day), you MUST output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              arrivalTime: {
                type: Type.STRING,
                description:
                  "Arrival time in HH:MM format. If there is no arrival (e.g., midnight split departure or full halt day), you MUST output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              from: {
                type: Type.STRING,
                description:
                  "Starting station name. If continuing a journey across midnight or pure halt, output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              to: {
                type: Type.STRING,
                description:
                  "Destination station name. If continuing a journey across midnight or pure halt, output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              absenceHours: { type: Type.NUMBER, description: "Total absence hours (numeric)" },
              baseRate: { type: Type.NUMBER, description: "Applicable base DA rate for the day (numeric)" },
              taPercentage: {
                type: Type.STRING,
                description:
                  "Calculated TA percentage. Must be one of: '0%', '25%', '30%', '50%', '70%', '100%'. Values like '200%', '300%', etc., are STRICTLY FORBIDDEN unless applying the PURE HALT DAY rule.",
              },
              amount: { type: Type.NUMBER },
              objectOfJourney: { type: Type.STRING, description: "Extract the official reason for this travel from documents or text." },
            },
            required: ["date", "trainNo", "departureTime", "arrivalTime", "from", "to", "absenceHours", "baseRate", "taPercentage", "amount", "objectOfJourney"]
          }
        },
        contingency_bill: {
          type: Type.ARRAY,
          description: "Array of contingency/conveyance records extracted from CONTINGENCY DETAILS.",
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, description: "Date of local journey (DD/MM/YYYY)" },
              mode: { type: Type.STRING, description: "Mode of transport (Auto, Bus, Taxi, etc.)" },
              from: { type: Type.STRING, description: "Starting location of local journey" },
              to: { type: Type.STRING, description: "Destination of local journey" },
              kms: { type: Type.STRING, description: "Distance in KM (leave empty '-' if flat fare)" },
              rate: { type: Type.STRING, description: "Rate per KM or flat fare amount" },
              amount: { type: Type.NUMBER, description: "Total amount calculated (Rate * KMs or flat fare)" },
              remarks: { type: Type.STRING, description: "Any remarks (e.g., Municipal rates applied)" }
            },
            required: ["date", "mode", "from", "to", "amount"]
          }
        }
      },
      required: ["ta_bill", "contingency_bill"]
    };

    const systemPrompt = buildTaSystemPrompt({ employeeName, basicPay, payLevel, designation });

    const preferredModel = process.env.GEMINI_MODEL || 'models/gemini-2.5-flash';
    const fallbackModel = process.env.GEMINI_MODEL_FALLBACK || 'models/gemini-2.5-pro';

    const generate = (model: string) =>
      ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: responseSchema,
          systemInstruction: systemPrompt,
        },
      });

    let response;
    try {
      response = await generate(preferredModel);
    } catch (e: any) {
      const status = e?.status || e?.response?.status;
      const message = String(e?.message || '');
      const isModelNotFound = status === 404 || message.includes('not found') || message.includes('NOT_FOUND');
      if (!isModelNotFound || fallbackModel === preferredModel) throw e;
      response = await generate(fallbackModel);
    }

    const jsonString = response.text;
    if (!jsonString) {
      throw new Error("Failed to generate JSON from AI.");
    }

    const travelData = JSON.parse(jsonString);

    const toNumber = (v: any) => {
      const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''));
      return Number.isFinite(n) ? n : 0;
    };

    // Strict numeric normalization to ensure Excel formulas (SUM) work reliably.
    if (Array.isArray(travelData.ta_bill)) {
      travelData.ta_bill = travelData.ta_bill.map((r: any) => ({
        ...r,
        amount: toNumber(r?.amount),
        baseRate: toNumber(r?.baseRate),
        absenceHours: toNumber(r?.absenceHours),
      }));
    }
    if (Array.isArray(travelData.contingency_bill)) {
      travelData.contingency_bill = normalizeContingencyRows(
        travelData.contingency_bill.map((r: any) => ({ ...r, amount: toNumber(r?.amount) }))
      );
    }

    // ── Sanitize AI hallucinations before data reaches the Excel formatter ──────
    // Fixes: bad time strings ("24:00", "00:00", "0:00"), bad station names
    // ("Outstation", "None", ""), and enforces "-" for halt/high-percentage rows.
    if (Array.isArray(travelData.ta_bill)) {
      travelData.ta_bill = sanitizeTaBillRows(travelData.ta_bill);
    }
    // ─────────────────────────────────────────────────────────────────────────────

    let totalTaAmount = 0;
    for (const data of travelData.ta_bill || []) {
      totalTaAmount += Number(data.amount) || 0;
    }

    let totalContingencyAmount = 0;
    for (const data of travelData.contingency_bill || []) {
      totalContingencyAmount += Number(data.amount) || 0;
    }

    const totalAmount = totalTaAmount + totalContingencyAmount;

    const taRows = (travelData.ta_bill || []) as TABillRow[];
    const contingencyRows = (travelData.contingency_bill || []) as ContingencyRow[];
    const profile: ProfilePayload = {
      employeeName,
      basicPay,
      payLevel,
      designation,
      department,
      appointmentDate,
      pfNo,
      ticketNo,
      passNo,
      headquarter,
      monthYear,
      billUnit: String(bodyBillUnit ?? '').trim() || undefined,
      billFormatPreference: billFormat,
    };

    if (mongoReady) {
      try {
        await TABillHistory.create({
          userId: user.uid,
          employeeName,
          designation,
          department,
          pfNo,
          monthYear,
          generatedDate: new Date(),
          totalAmount,
          taAmount: totalTaAmount,
          contingencyAmount: totalContingencyAmount,
          journeyCount: (travelData.ta_bill || []).length,
          contingencyCount: (travelData.contingency_bill || []).length,
          snapshot: snapshotForHistory(profile, travelData),
        });
        console.log('Saved TA bill summary to MongoDB.');
      } catch (mongoErr) {
        console.error('Failed to save TA bill history:', mongoErr);
      }
    }

    const buffer = await buildExcelBuffer({
      profile,
      taRows,
      contingencyRows,
      totalTaAmount,
      totalContingencyAmount,
      billFormat,
    });

    const baseFile = `TA_Bill_${(employeeName || 'Generated').replace(/\s+/g, '_')}`;
    const wantZip = String(req.body?.exportPackage ?? '').toLowerCase() === 'zip';
    if (wantZip) {
      const pdfBuf = await buildPdfBuffer({
        profile,
        taRows,
        contingencyRows,
        totalTaAmount,
        totalContingencyAmount,
        billFormat,
      });
      const zip = new JSZip();
      zip.file(`${baseFile}.xlsx`, Buffer.from(buffer));
      zip.file(`${baseFile}.pdf`, pdfBuf);
      const zipOut = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${baseFile}.zip"`);
      return res.send(zipOut);
    }

    res.setHeader('Content-Disposition', `attachment; filename="${baseFile}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(Buffer.from(buffer));

  } catch (error: any) {
    console.error("Error generating TA:", error);
    res.status(500).json({ error: error.message || "An error occurred during processing." });
  }
});

// Preview endpoint: returns structured JSON for UI review/edit (no file download)
app.post('/api/generate-ta/preview', verifyToken, upload.fields([
  { name: 'documents', maxCount: 10 }
]), async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) throw new Error("API key is missing. Please ensure GEMINI_API_KEY or API_KEY is set in the environment.");
    const ai = new GoogleGenAI({ apiKey });

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const documentFiles = files['documents'] || [];

    const profile: ProfilePayload = {
      employeeName: req.body.employeeName,
      basicPay: req.body.basicPay,
      payLevel: req.body.payLevel,
      designation: req.body.designation,
      department: req.body.department,
      appointmentDate: req.body.appointmentDate,
      pfNo: req.body.pfNo,
      ticketNo: req.body.ticketNo,
      passNo: String(req.body.passNo ?? ''),
      headquarter: req.body.headquarter,
      monthYear: req.body.monthYear,
      billUnit: String(req.body.billUnit ?? '').trim() || undefined,
    };

    const manualDetails = req.body.manualDetails;

    const parts: any[] = [];
    parts.push({
      text: `JOURNEY & CONTINGENCY DETAILS (single input — you must extract BOTH ta_bill AND contingency_bill from this):\n${manualDetails || '(No details provided — extract from attached documents if available.)'}\n\nExtract TA (long-distance train/flight) entries into ta_bill and local conveyance (auto/bus/taxi) entries into contingency_bill from the above text and any attached documents.`
    });
    for (const doc of documentFiles) {
      parts.push({
        inlineData: { mimeType: doc.mimetype, data: doc.buffer.toString('base64') }
      });
    }

    // Reuse the same schema as main endpoint (already strict numeric normalization happens after parse)
    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        ta_bill: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, description: "DD/MM/YYYY" },
              trainNo: { type: Type.STRING },
              departureTime: {
                type: Type.STRING,
                description:
                  "Departure time in HH:MM format. If there is no departure (e.g., midnight split arrival or full halt day), you MUST output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              arrivalTime: {
                type: Type.STRING,
                description:
                  "Arrival time in HH:MM format. If there is no arrival (e.g., midnight split departure or full halt day), you MUST output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              from: {
                type: Type.STRING,
                description:
                  "Starting station name. If continuing a journey across midnight or pure halt, output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              to: {
                type: Type.STRING,
                description:
                  "Destination station name. If continuing a journey across midnight or pure halt, output exactly '-'. Empty strings are STRICTLY FORBIDDEN. Values like 'N/A', 'NA', 'None', or 'Outstation' are STRICTLY FORBIDDEN. You must use exactly '-'.",
              },
              absenceHours: { type: Type.NUMBER },
              baseRate: { type: Type.NUMBER },
              taPercentage: {
                type: Type.STRING,
                description:
                  "Calculated TA percentage. Must be one of: '0%', '25%', '30%', '50%', '70%', '100%'. Values like '200%', '300%', etc., are STRICTLY FORBIDDEN unless applying the PURE HALT DAY rule.",
              },
              amount: { type: Type.NUMBER },
              objectOfJourney: { type: Type.STRING, description: "Extract the official reason for this travel from documents or text." },
            },
            required: ["date", "trainNo", "departureTime", "arrivalTime", "from", "to", "absenceHours", "baseRate", "taPercentage", "amount", "objectOfJourney"]
          }
        },
        contingency_bill: {
          type: Type.ARRAY,
          description: "Array of contingency/conveyance records extracted from CONTINGENCY DETAILS.",
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, description: "Date of local journey (DD/MM/YYYY)" },
              mode: { type: Type.STRING, description: "Mode of transport (Auto, Bus, Taxi, etc.)" },
              from: { type: Type.STRING, description: "Starting location of local journey" },
              to: { type: Type.STRING, description: "Destination of local journey" },
              kms: { type: Type.STRING, description: "Distance in KM (leave empty '-' if flat fare)" },
              rate: { type: Type.STRING, description: "Rate per KM or flat fare amount" },
              amount: { type: Type.NUMBER, description: "Total amount calculated (Rate * KMs or flat fare)" },
              remarks: { type: Type.STRING, description: "Any remarks (e.g., Municipal rates applied)" }
            },
            required: ["date", "mode", "from", "to", "amount"]
          }
        }
      },
      required: ["ta_bill", "contingency_bill"]
    };

    const systemPrompt = buildTaSystemPrompt({
      employeeName: profile.employeeName,
      basicPay: profile.basicPay,
      payLevel: profile.payLevel,
      designation: profile.designation,
    });

    const preferredModel = process.env.GEMINI_MODEL || 'models/gemini-2.5-flash';
    const fallbackModel = process.env.GEMINI_MODEL_FALLBACK || 'models/gemini-2.5-pro';
    const generate = (model: string) =>
      ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema,
          systemInstruction: systemPrompt,
        },
      });

    let response;
    try {
      response = await generate(preferredModel);
    } catch (e: any) {
      const status = e?.status || e?.response?.status;
      const message = String(e?.message || '');
      const isModelNotFound = status === 404 || message.includes('not found') || message.includes('NOT_FOUND');
      if (!isModelNotFound || fallbackModel === preferredModel) throw e;
      response = await generate(fallbackModel);
    }

    const jsonString = response.text;
    if (!jsonString) throw new Error("Failed to generate JSON from AI.");
    const travelData = JSON.parse(jsonString);

    const toNumber = (v: any) => {
      const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''));
      return Number.isFinite(n) ? n : 0;
    };
    if (Array.isArray(travelData.ta_bill)) {
      travelData.ta_bill = travelData.ta_bill.map((r: any) => ({
        ...r,
        amount: toNumber(r?.amount),
        baseRate: toNumber(r?.baseRate),
        absenceHours: toNumber(r?.absenceHours),
      }));
    }
    if (Array.isArray(travelData.contingency_bill)) {
      travelData.contingency_bill = normalizeContingencyRows(
        travelData.contingency_bill.map((r: any) => ({ ...r, amount: toNumber(r?.amount) }))
      );
    }

    // ── Sanitize AI hallucinations before returning preview data to the UI ───────
    if (Array.isArray(travelData.ta_bill)) {
      travelData.ta_bill = sanitizeTaBillRows(travelData.ta_bill);
    }
    // ─────────────────────────────────────────────────────────────────────────────

    let totalTaAmount = 0;
    for (const d of travelData.ta_bill || []) totalTaAmount += Number(d.amount) || 0;
    let totalContingencyAmount = 0;
    for (const d of travelData.contingency_bill || []) totalContingencyAmount += Number(d.amount) || 0;

    res.json({
      profile,
      travelData,
      totals: {
        taAmount: totalTaAmount,
        contingencyAmount: totalContingencyAmount,
        totalAmount: totalTaAmount + totalContingencyAmount,
        amountInWords: numberToWords(totalTaAmount),
      },
    });
  } catch (error: any) {
    console.error("Error generating TA preview:", error);
    res.status(500).json({ error: error.message || "An error occurred during processing." });
  }
});

// Render endpoint: accepts edited JSON and returns Excel, PDF, or ZIP (both)
app.post('/api/generate-ta/render', verifyToken, express.json({ limit: '2mb' }), async (req, res) => {
  try {
    const { profile: rawProfile, travelData, format, billFormat: bodyBillFormat } = req.body || {};
    const taRows = (travelData?.ta_bill || []) as TABillRow[];
    const contingencyRows = (travelData?.contingency_bill || []) as ContingencyRow[];

    const totalTaAmount = taRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const totalContingencyAmount = contingencyRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

    const billFormat = normalizeBillFormat(
      bodyBillFormat ?? (rawProfile as ProfilePayload | undefined)?.billFormatPreference
    );
    const profile = { ...(rawProfile || {}), billFormatPreference: billFormat } as ProfilePayload;

    const recordRenderHistory = async () => {
      if (!mongoReady) return;
      try {
        const uid = (req as any).user.uid;
        await TABillHistory.create({
          userId: uid,
          employeeName: profile.employeeName,
          designation: profile.designation,
          department: profile.department,
          pfNo: profile.pfNo,
          monthYear: profile.monthYear,
          generatedDate: new Date(),
          totalAmount: totalTaAmount + totalContingencyAmount,
          taAmount: totalTaAmount,
          contingencyAmount: totalContingencyAmount,
          journeyCount: taRows.length,
          contingencyCount: contingencyRows.length,
          snapshot: snapshotForHistory(profile, travelData || { ta_bill: [], contingency_bill: [] }),
        });
      } catch (e) {
        console.error('Failed to save TA bill history (render):', e);
      }
    };

    const baseName = `TA_Bill_${(profile.employeeName || 'Generated').replace(/\s+/g, '_')}`;
    const excelArgs = {
      profile,
      taRows,
      contingencyRows,
      totalTaAmount,
      totalContingencyAmount,
      billFormat,
    };
    const pdfArgs = { ...excelArgs };

    if (format === 'zip') {
      const xlsxBuffer = await buildExcelBuffer(excelArgs);
      const pdfBuf = await buildPdfBuffer(pdfArgs);
      await recordRenderHistory();
      const zip = new JSZip();
      zip.file(`${baseName}.xlsx`, Buffer.from(xlsxBuffer));
      zip.file(`${baseName}.pdf`, pdfBuf);
      const zipOut = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.zip"`);
      return res.send(zipOut);
    }

    if (format === 'pdf') {
      const pdf = await buildPdfBuffer(pdfArgs);
      await recordRenderHistory();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
      return res.send(pdf);
    }

    const xlsxBuffer = await buildExcelBuffer(excelArgs);
    await recordRenderHistory();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
    return res.send(Buffer.from(xlsxBuffer));
  } catch (error: any) {
    console.error("Error rendering TA:", error);
    res.status(500).json({ error: error.message || "An error occurred during processing." });
  }
});

// Train Status API Endpoint — railkit primary, Gemini fallback when quota exhausted
app.get('/api/train-status', async (req, res) => {
  const { trainNo, date } = req.query; // date format expected: DD-MM-YYYY
  if (!trainNo || !date) {
    return res.status(400).json({ error: 'trainNo and date (DD-MM-YYYY) are required.' });
  }

  // ── 1. Try railkit first ──────────────────────────────────────────────────
  if (process.env.RAILKIT_API_KEY) {
    try {
      const status = await trackTrain(trainNo.toString(), date.toString());
      if (status && status.success && status.data) {
        const rd = status.data;
        const unified = {
          trainName: rd.trainName,
          trainNo: rd.trainNo,
          date: rd.date,
          currentStatus: rd.statusNote,
          stations: (rd.timeline || [])
            .filter((t: any) => t.type === 'stoppage')
            .map((t: any) => ({
              stationCode: t.stationCode,
              stationName: t.stationName,
              scheduledArrival: t.arrival?.scheduled,
              actualArrival: t.arrival?.actual,
              scheduledDeparture: t.departure?.scheduled,
              actualDeparture: t.departure?.actual,
              delay: t.arrival?.delay || t.departure?.delay
            }))
        };
        return res.json({ source: 'railkit', data: unified });
      }
      return res.json({ source: 'railkit', data: status });
    } catch (railkitErr: any) {
      const msg = String(railkitErr?.message ?? '').toLowerCase();
      // Only fall through to Gemini if the error is quota/limit related
      const isQuota = msg.includes('quota') || msg.includes('limit') || msg.includes('429') ||
                      msg.includes('exceeded') || msg.includes('request') || msg.includes('unauthorized');
      if (!isQuota) {
        // Non-quota error (bad train no, network issue etc.) — return it directly
        return res.status(502).json({ error: railkitErr.message || 'RailKit error' });
      }
      console.warn('RailKit quota exhausted, falling back to Gemini AI.');
    }
  }

  // ── 2. Gemini fallback ────────────────────────────────────────────────────
  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({ error: 'No API key available (RailKit quota exhausted, Gemini key missing).' });
  }
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const prompt = `You are an Indian Railways information assistant.

Provide the train running status for Train Number ${trainNo} on date ${date}.
Return a JSON object with the following structure:
{
  "trainName": "<train name>",
  "trainNo": "${trainNo}",
  "date": "${date}",
  "disclaimer": "This is an AI-generated estimate based on scheduled times. For real-time accuracy, verify on NTES/RailRadar.",
  "stations": [
    {
      "stationCode": "<code>",
      "stationName": "<name>",
      "scheduledArrival": "<HH:MM or -- for origin>",
      "scheduledDeparture": "<HH:MM or -- for destination>",
      "dayCount": <1 or 2 etc>
    }
  ]
}
Return ONLY the JSON, no markdown.`;
    const geminiRes = await ai.models.generateContent({
      model: 'gemini-2.0-flash',
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    });
    const raw = (geminiRes.text ?? '').replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(raw);
    return res.json({ source: 'gemini-fallback', data: parsed });
  } catch (geminiErr: any) {
    console.error('Gemini fallback also failed:', geminiErr);
    return res.status(500).json({ error: 'Both RailKit and Gemini failed. ' + (geminiErr.message || '') });
  }
});

async function startServer() {
  const findFreePort = async (preferredPort: number) => {
    // Try preferredPort first, then increment until available.
    for (let port = preferredPort; port < preferredPort + 100; port++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const server = net.createServer();
          server.unref();
          server.on('error', reject);
          server.listen({ port, host: '0.0.0.0' }, () => {
            server.close(() => resolve());
          });
        });
        return port;
      } catch (err: any) {
        if (err?.code === 'EADDRINUSE') continue;
        // Some environments may throw EPERM for low ports; just try next.
        continue;
      }
    }

    // Fallback: let OS choose an ephemeral free port.
    return await new Promise<number>((resolve) => {
      const server = net.createServer();
      server.unref();
      server.listen({ port: 0, host: '0.0.0.0' }, () => {
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : preferredPort;
        server.close(() => resolve(port));
      });
    });
  };

  const port = await findFreePort(PREFERRED_PORT);

  await connectMongo();

  if (process.env.NODE_ENV !== "production") {
    const preferredHmrPort = Number(process.env.HMR_PORT) || 24679;
    const hmrPort = await findFreePort(preferredHmrPort);
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { port: hmrPort } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
