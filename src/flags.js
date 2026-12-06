// Human-readable explanations for the pipeline's data-quality flags.
// "note" flags matter to a reader; "tech" flags are about how a number was
// mapped and only show inside the per-company "data notes" disclosure.

export const FLAG_TEXT = {
  en: {
    operating_income_not_presented: "Doesn't report operating income under its IFRS presentation (typical for trading houses), so EBITDA and EV/EBITDA aren't meaningful.",
    operating_income_missing: "Operating income wasn't found in the filing, so EBITDA and EV/EBITDA aren't available.",
    shares_split_adjusted: "Share count adjusted for a stock split after the fiscal year end.",
    d_and_a_includes_impairment: "D&A includes impairment losses (the filing doesn't split them out), so EBITDA is slightly overstated.",
    d_and_a_missing: "Depreciation & amortisation wasn't found, so EBITDA isn't available.",
    debt_leases_only: "Only lease liabilities are reported as debt; the company has little or no borrowing.",
    debt_missing: "Debt wasn't found in the filing, so EV and EV multiples aren't available.",
    ev_missing: "Enterprise value couldn't be computed.",
    ev_non_positive: "Cash exceeds market cap plus debt, so EV is zero or negative and EV multiples aren't meaningful.",
    ev_ebitda_outlier: "EV/EBITDA is unusually high (above 60x): treat with care.",
    ev_sales_outlier: "EV/Sales is unusually high (above 20x): treat with care.",
    revenue_from_summary: "Revenue taken from the filing's summary table (no single revenue line in the income statement).",
    revenue_missing: "Revenue wasn't found in the filing.",
    amendment_used: "Figures come from an amended annual report.",
    price_missing: "No share price was available at the last refresh.",
    shares_outstanding_suspicious: "Share count looks unusual relative to issued shares: treat with care.",
    debt_zero_for_large_company: "No debt found for a large company: treat EV with care.",
    filing_not_found: "No annual report was found on EDINET in the last 400 days.",
    parse_failed: "The filing couldn't be read.",
    via_pattern: "{what} mapped from a company-specific XBRL element.",
  },
  ja: {
    operating_income_not_presented: "IFRSの表示上、営業利益を開示していません（総合商社に多い）。そのためEBITDAとEV/EBITDAは算出しません。",
    operating_income_missing: "書類から営業利益が取得できず、EBITDAとEV/EBITDAは算出できません。",
    shares_split_adjusted: "決算期末後の株式分割に合わせて株式数を調整しています。",
    d_and_a_includes_impairment: "減価償却費に減損損失が含まれており（書類上分離されていない）、EBITDAはやや過大です。",
    d_and_a_missing: "減価償却費が取得できず、EBITDAは算出できません。",
    debt_leases_only: "有利子負債はリース負債のみで、借入はほぼありません。",
    debt_missing: "有利子負債が取得できず、EVとEV倍率は算出できません。",
    ev_missing: "企業価値（EV）を算出できませんでした。",
    ev_non_positive: "現金が時価総額と負債の合計を上回るため、EVがゼロ以下となりEV倍率は意味を持ちません。",
    ev_ebitda_outlier: "EV/EBITDAが異常に高い（60倍超）ため注意してください。",
    ev_sales_outlier: "EV/売上高が異常に高い（20倍超）ため注意してください。",
    revenue_from_summary: "売上高は「主要な経営指標等の推移」から取得（損益計算書に単一の売上科目がないため）。",
    revenue_missing: "書類から売上高が取得できませんでした。",
    amendment_used: "訂正報告書の数値を使用しています。",
    price_missing: "前回更新時に株価を取得できませんでした。",
    shares_outstanding_suspicious: "発行済株式数に対して株式数が不自然です。注意してください。",
    debt_zero_for_large_company: "大企業にもかかわらず有利子負債が見つかりません。EVに注意してください。",
    filing_not_found: "直近400日間にEDINET上の有価証券報告書が見つかりませんでした。",
    parse_failed: "書類を読み取れませんでした。",
    via_pattern: "{what}は企業独自のXBRL要素から取得。",
  },
};

const WHAT = {
  en: { revenue: "Revenue", operating_income: "Operating income", d_and_a: "D&A", debt: "Debt", net_income: "Net income",
        total_equity: "Equity", cash: "Cash", shares: "Share count" },
  ja: { revenue: "売上高", operating_income: "営業利益", d_and_a: "減価償却費", debt: "有利子負債", net_income: "当期純利益",
        total_equity: "純資産", cash: "現金", shares: "株式数" },
};

// Flags a casual reader should see next to the numbers.
const NOTE = new Set([
  "operating_income_not_presented", "operating_income_missing", "shares_split_adjusted",
  "d_and_a_includes_impairment", "d_and_a_missing", "debt_leases_only", "debt_missing",
  "ev_non_positive", "ev_ebitda_outlier", "ev_sales_outlier", "amendment_used", "price_missing",
  "shares_outstanding_suspicious", "debt_zero_for_large_company", "filing_not_found", "parse_failed",
  "revenue_missing",
]);

function patternWhat(flag) {
  // e.g. revenue_via_pattern, debt_short_term_borrowings_via_pattern
  const base = flag.replace(/_via_pattern$/, "");
  if (base.startsWith("debt_")) return "debt";
  return base;
}

/** Split a company's flags into reader-facing notes and technical notes, as text. */
export function describeFlags(flags, lang = "en") {
  const T = FLAG_TEXT[lang] || FLAG_TEXT.en;
  const W = WHAT[lang] || WHAT.en;
  const set = new Set(flags || []);
  // "not presented" already explains the missing operating income
  if (set.has("operating_income_not_presented")) set.delete("operating_income_missing");
  // a missing debt line explains missing EV
  if (set.has("debt_missing")) { set.delete("ev_missing"); set.delete("debt_zero_for_large_company"); }
  const notes = [], tech = [], seenWhat = new Set();
  for (const f of set) {
    if (f.endsWith("_via_pattern")) {
      const w = patternWhat(f);
      if (seenWhat.has(w)) continue;
      seenWhat.add(w);
      tech.push(T.via_pattern.replace("{what}", W[w] || w));
    } else if (T[f]) {
      (NOTE.has(f) ? notes : tech).push(T[f]);
    } else {
      tech.push(f);
    }
  }
  return { notes, tech };
}

/** The flag that best explains why a given multiple is n/m, as text (or null). */
export function nmFlagReason(flags, multiple, lang = "en") {
  const T = FLAG_TEXT[lang] || FLAG_TEXT.en;
  const set = new Set(flags || []);
  const order = {
    ev_ebitda: ["operating_income_not_presented", "operating_income_missing", "d_and_a_missing", "debt_missing", "ev_missing", "ev_non_positive", "price_missing"],
    ev_sales: ["revenue_missing", "debt_missing", "ev_missing", "ev_non_positive", "price_missing"],
    pe: ["price_missing"],
    pb: ["price_missing"],
  }[multiple] || [];
  for (const f of order) if (set.has(f)) return T[f];
  return null;
}
