import { formatLinesTime, LINES_CREDIT } from "../domain/betting-lines";
import { lastLinesError } from "../storage/betting-lines";
import { useMemo, useState } from "react";
import type { Model } from "../domain/valuation";
import { settingsSchema, tableNames, type Settings } from "../domain/contracts";
import { leagueMatchupRows } from "../domain/league";
import { forecastUse, type WeeklyNumber } from "../domain/weekly-forecast";
import { Segmented } from "../ui/primitives";
import type { GemTrackingState } from "../domain/gem-tracking";
import { historicalLabelAudit } from "../domain/historical-label-reference";
import { effectiveLabelRules } from "../domain/label-rules";
import { DataTable, fmt } from "../ui/components";
import { PlayerName } from "../ui/PlayerName";
import { GemTracking } from "./GemTracking";
import { backtestMatchup } from "../domain/mppg-tuning";
import { nflverseCoverage } from "../domain/nflverse-coverage";
import type { NflverseData } from "../storage/nflverse-data";

interface SettingField {
  key: keyof Settings;
  label: string;
  desc: string;
  step?: string;
  unit?: string;
}

const SETTING_GROUPS: {
  title: string;
  description: string;
  fields: SettingField[];
}[] = [
  {
    title: "Forecast",
    description: "Baseline scoring projection and touchdown expectation rates.",
    fields: [
      {
        key: "PriorGames",
        label: "Prior games for forecast confidence",
        desc: "Games of history before season projections reach full weight.",
        step: "1",
        unit: "games",
      },
      {
        key: "RecentWeight",
        label: "Recent PPG weight",
        desc: "Weight applied to recent games versus season baseline.",
        step: "0.01",
        unit: "share",
      },
      {
        key: "CarriesPerTD",
        label: "Carries per rushing TD",
        desc: "League baseline carry count expected per rushing touchdown.",
        step: "0.1",
        unit: "carries",
      },
      {
        key: "TargetsPerTD",
        label: "Targets per receiving TD",
        desc: "League baseline target count expected per receiving touchdown.",
        step: "0.1",
        unit: "targets",
      },
    ],
  },
  {
    title: "Consistency",
    description: "Adjustments for weekly variance and scoring reliability.",
    fields: [
      {
        key: "ConsistencyCoefficient",
        label: "Consistency loss weight",
        desc: "Penalty coefficient applied for weekly scoring volatility.",
        step: "0.01",
        unit: "weight",
      },
      {
        key: "ConsistencyCap",
        label: "Consistency penalty cap",
        desc: "Maximum consistency loss penalty applied to value.",
        step: "0.01",
        unit: "cap",
      },
      {
        key: "MinConsistencyGames",
        label: "Minimum games for consistency",
        desc: "Minimum completed games before consistency penalties apply.",
        step: "1",
        unit: "games",
      },
    ],
  },
  {
    title: "Gem rules",
    description: "Criteria for prospective breakout targets and waiver gems.",
    fields: [
      {
        key: "MinOpportunity",
        label: "Minimum opportunities baseline",
        desc: "Minimum season opportunities required for classification.",
        step: "1",
        unit: "opps",
      },
      {
        key: "GemMinGames",
        label: "Minimum games played",
        desc: "Games needed to evaluate candidate breakout trajectories.",
        step: "1",
        unit: "games",
      },
      {
        key: "GemMinGap",
        label: "Opportunity point gap",
        desc: "Minimum expected versus actual point gap to trigger gem alert.",
        step: "0.1",
        unit: "pts",
      },
      {
        key: "GemMinGapPct",
        label: "Opportunity point gap %",
        desc: "Minimum percentage gap between expected and actual scoring.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "GemMinPriorGames",
        label: "Minimum prior games",
        desc: "Historical games required before gem signals evaluate.",
        step: "1",
        unit: "games",
      },
      {
        key: "GemTrendFloor",
        label: "Trend point floor",
        desc: "Absolute PPG improvement needed across recent performances.",
        step: "0.1",
        unit: "pts",
      },
      {
        key: "GemTrendPctFloor",
        label: "Trend percentage floor",
        desc: "Relative percentage growth required across recent performances.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "GemWRTargets",
        label: "WR minimum targets",
        desc: "Recent target volume required for WR breakout eligibility.",
        step: "1",
        unit: "targets",
      },
      {
        key: "GemWRShare",
        label: "WR target share",
        desc: "Team target share percentage required for WR gem classification.",
        step: "0.01",
        unit: "share",
      },
      {
        key: "GemTETargets",
        label: "TE minimum targets",
        desc: "Recent target volume required for TE breakout eligibility.",
        step: "1",
        unit: "targets",
      },
      {
        key: "GemTEShare",
        label: "TE target share",
        desc: "Team target share percentage required for TE gem classification.",
        step: "0.01",
        unit: "share",
      },
      {
        key: "GemRBOpportunities",
        label: "RB minimum opportunities",
        desc: "Combined carries and targets required for RB breakout watch.",
        step: "1",
        unit: "opps",
      },
      {
        key: "GemRBRushShare",
        label: "RB rushing share",
        desc: "Percentage of team rushing attempts handled by the player.",
        step: "0.01",
        unit: "share",
      },
      {
        key: "GemRBTargetShare",
        label: "RB target share",
        desc: "Percentage of team pass targets directed to the running back.",
        step: "0.01",
        unit: "share",
      },
    ],
  },
  {
    title: "Grades",
    description: "Positional balance thresholds and league power grading.",
    fields: [
      {
        key: "GradeDMinus",
        label: "Grade D- threshold",
        desc: "Relative rating boundary for D- rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeD",
        label: "Grade D threshold",
        desc: "Relative rating boundary for D rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeDPlus",
        label: "Grade D+ threshold",
        desc: "Relative rating boundary for D+ rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeCMinus",
        label: "Grade C- threshold",
        desc: "Relative rating boundary for C- rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeC",
        label: "Grade C threshold",
        desc: "Relative rating boundary for C rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeCPlus",
        label: "Grade C+ threshold",
        desc: "Relative rating boundary for C+ rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeBMinus",
        label: "Grade B- threshold",
        desc: "Relative rating boundary for B- rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeB",
        label: "Grade B threshold",
        desc: "Relative rating boundary for B rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeBPlus",
        label: "Grade B+ threshold",
        desc: "Relative rating boundary for B+ rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeAMinus",
        label: "Grade A- threshold",
        desc: "Relative rating boundary for A- rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeA",
        label: "Grade A threshold",
        desc: "Relative rating boundary for A rank.",
        step: "0.01",
        unit: "rating",
      },
      {
        key: "GradeAPlus",
        label: "Grade A+ threshold",
        desc: "Relative rating boundary for A+ rank.",
        step: "0.01",
        unit: "rating",
      },
    ],
  },
  {
    title: "Trades",
    description: "Surplus index value calculations and package loss tolerance.",
    fields: [
      {
        key: "Premium",
        label: "Package premium exponent",
        desc: "Scaling premium applied to multi-player consolidation trades.",
        step: "0.01",
        unit: "mult",
      },
      {
        key: "FairBandPct",
        label: "Fair trade tolerance %",
        desc: "Allowable value percentage difference considered a fair trade.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "ExcellentPct",
        label: "Excellent gain threshold %",
        desc: "Percentage surplus advantage designating an Excellent trade.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "StealPct",
        label: "Steal gain threshold %",
        desc: "Percentage surplus advantage designating a Steal deal.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "BadLossPct",
        label: "Bad trade loss threshold %",
        desc: "Percentage deficit threshold designating a Bad trade.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "HorribleLossPct",
        label: "Horrible trade loss threshold %",
        desc: "Percentage deficit threshold designating a Horrible trade.",
        step: "0.01",
        unit: "%",
      },
      {
        key: "ReserveCutoff",
        label: "Reserve eligibility cutoff",
        desc: "Proportionate cutoff for scoring reserve player contributions.",
        step: "0.01",
        unit: "share",
      },
    ],
  },
];

export function ModelView({
  m,
  change,
  tracking = null,
  part,
  nflverseData = null,
  weeklyNumber = "new",
  onWeeklyNumber,
}: {
  // The Gameday Plus Lab shows the settings and the audits on separate pages; omitted shows everything, as before.
  part?: "settings" | "audits";
  m: Model;
  change: (s: Settings) => void;
  tracking?: Promise<GemTrackingState> | null;
  nflverseData?: NflverseData | null;
  weeklyNumber?: WeeklyNumber;
  onWeeklyNumber?: (choice: WeeklyNumber) => void;
}) {
  const [message, setMessage] = useState("");
  const coverage = nflverseCoverage(m, nflverseData?.players ?? null);
  const forecast = nflverseData?.forecast;
  const forecastWhen = forecast ? `${new Date(forecast.runUTC).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${formatLinesTime(forecast.runUTC)}` : "";
  const unconfirmed = forecast?.teams.filter((team) => team.qbStatus === "unconfirmed").map((team) => team.team).sort().join(", ") ?? "";
  const forecastStatus = !forecast ? "Forecast: not built"
    : forecast.week === null ? `Forecast: no week to forecast (built ${forecastWhen})`
    : `Forecast for Week ${forecast.week}: ${forecast.rows.length} players, built ${forecastWhen}, trained on ${forecast.trainingRows.toLocaleString("en-US")} player-games`
      + (unconfirmed ? ` · QB starter unconfirmed: ${unconfirmed}` : "")
      + (Date.now() - Date.parse(forecast.runUTC) > 36 * 3_600_000 ? " · older than 36 hours" : "");
  // Build compact method context from aggregate-only evidence and the same effective settings used by classification.
  const labelAudit = historicalLabelAudit(m);
  const labelRules = effectiveLabelRules(m.settings);
  // Only run the historical matchup check when the audit view is opened.
  const matchupAudit = useMemo(() => !part || part === "audits" ? backtestMatchup(m) : null, [m, part]);

  const league = m.dataset.league;
  const leagueSheets: { name: string; rows: Record<string, unknown>[]; utc: string | null }[] = [
    ...(league?.matchups ? [{ name: "Matchups", rows: leagueMatchupRows(m.dataset), utc: league.matchupsUTC }] : []),
    ...(league?.settings ? [{ name: "League_Settings", rows: league.settings, utc: league.settingsUTC }] : []),
  ];

  return (
    <>
      {(!part || part === "settings") && (
        <div className="gd-model-settings">
          <h2 className="gd-h2">Model settings</h2>
          {message && (
            <p className="notice danger" role="alert">
              {message}
            </p>
          )}
          {onWeeklyNumber && (
            <section className="gd-card gd-settings-group">
              <div className="gd-settings-group-header">
                <h3 className="gd-settings-group-title">Weekly number</h3>
                <p className="gd-muted">
                  New MPPG is 30% the nightly forecast and 70% ESPN&apos;s weekly projection for RB, WR and TE, and half of each for QB. Old uses the previous formula. Applies everywhere and syncs with your account.
                </p>
              </div>
              <Segmented label="Weekly number" options={["new", "old"] as const} value={weeklyNumber} onChange={onWeeklyNumber} />
            </section>
          )}
          {SETTING_GROUPS.map((group) => (
            <section key={group.title} className="gd-card gd-settings-group">
              <div className="gd-settings-group-header">
                <h3 className="gd-settings-group-title">{group.title}</h3>
                <p className="gd-muted">{group.description}</p>
              </div>
              <div className="gd-settings-group-grid">
                {group.fields.map((field) => (
                  <label key={field.key} className="gd-edit-control">
                    <div className="gd-edit-control-head">
                      <span className="gd-edit-label">{field.label}</span>
                      {field.unit && (
                        <small className="gd-edit-unit">{field.unit}</small>
                      )}
                    </div>
                    <input
                      type="number"
                      step={field.step ?? "any"}
                      className="gd-edit-input"
                      value={m.settings[field.key]}
                      onChange={(e) => {
                        const candidate = {
                          ...m.settings,
                          [field.key]: e.target.valueAsNumber,
                        };
                        const result = settingsSchema.safeParse(candidate);
                        if (result.success) {
                          change(result.data);
                          setMessage("");
                        } else {
                          setMessage(
                            `${field.label}: ${result.error.issues.map((x) => x.message).join("; ")}`,
                          );
                        }
                      }}
                    />
                    <span className="gd-edit-desc">{field.desc}</span>
                  </label>
                ))}
              </div>
            </section>
          ))}
          <p className="gd-muted">
            Expected PPG is the scoring forecast. Value PPG adjusts it for
            consistency. Surplus index measures value above available
            replacements.
          </p>
        </div>
      )}
      {/* Automatic dated comparisons remain separate from current settings, historical summaries and live labels. */}
      {!part && <GemTracking tracking={tracking} />}
      {(!part || part === "audits") && (
        <>
          <section className="gd-card gd-audit-card" style={{ "--i": 0 } as React.CSSProperties} aria-label="MPPG matchup check">
            <h2 className="gd-h2">MPPG matchup check</h2>
            {matchupAudit?.ready ? <>
              <p>{matchupAudit.playerWeeks} player-weeks across {matchupAudit.weeks} weeks.</p>
              <table><thead><tr><th>Variant</th><th>Average miss</th><th>Start/sit hit rate</th></tr></thead><tbody>
                {matchupAudit.results.map((row) => <tr key={row.label}><td>{row.label}{row.best && <strong> · Best average miss</strong>}</td><td>{row.averageMiss.toFixed(2)}</td><td>{row.hitRate === null ? "—" : `${(row.hitRate * 100).toFixed(1)}%`}</td></tr>)}
              </tbody></table>
            </> : <p>{matchupAudit?.message}</p>}
            <p>{m.lines ? `Betting lines: ${m.lines.season}, ${m.lines.games.length} games, as of ${formatLinesTime(m.lines.fetchedUTC)}` : `Betting lines: unavailable${lastLinesError ? " (last attempt " + formatLinesTime(lastLinesError) + ")" : ""}`} · {LINES_CREDIT}</p>
            <section aria-label="nflverse data">
              <h3 className="gd-h2">nflverse data</h3>
              {nflverseData ? <>
                <table><thead><tr><th>File</th><th>Status</th><th>Rows</th><th>Source updated</th></tr></thead><tbody>
                  {Object.entries(nflverseData.manifest.files).map(([name, entry]) => <tr key={name}>
                    <td>{name}</td><td>{entry.status}</td><td>{entry.rows}</td>
                    <td>{entry.sourceUTC ? `${new Date(entry.sourceUTC).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${formatLinesTime(entry.sourceUTC)}` : "—"}</td>
                  </tr>)}
                </tbody></table>
              </> : <p>nflverse data not built (run npm run nflverse:fetch, or use the published site).</p>}
              <p>{m.availability && (m.availability.injuriesUTC || m.availability.rostersUTC) ? `Availability for Week ${m.availability.week}: ${Object.values(m.availability.entries).filter((entry) => entry.reserve || entry.report !== null).length} players with a status` : `Availability: no report for Week ${m.current} yet`}</p>
              <p>{forecastStatus}</p>
              <p>{forecastUse(nflverseData, Number(m.dataset.tables.ModelContext[0].Season), m.current, weeklyNumber).text}</p>
              {nflverseData && <>
                <p>Rostered players matched: {coverage.matched} of {coverage.total}</p>
                {coverage.matched < coverage.total && <p>Unmatched: {coverage.unmatched.join(", ")}</p>}
              </>}
              <p>Data: nflverse (CC-BY 4.0) · Player IDs: DynastyProcess</p>
              {nflverseData?.weather && <p>{nflverseData.weather.credit}</p>}
            </section>
            <p>Uses points per game to date in place of Expected PPG, and only data available before each week. Settings change only on the owner's request.</p>
            <p>Defense totals include only players present in the imported dataset.</p>
          </section>
          {/* Keep research and rule inventories collapsed while preserving the existing settings and baseline workflow. */}
          <section className="gd-card gd-audit-card" style={{ "--i": 1 } as React.CSSProperties}>
            <div className="gd-audit-card-head">
              <h2 className="gd-h2">Player-label evidence</h2>
              <p className="gd-muted">{labelAudit.version}</p>
            </div>
            <p>{labelAudit.status}</p>
            <details>
              <summary>Historical label research</summary>
              <p>{labelAudit.outcome}</p>
              <p>{labelAudit.volume}</p>
              <DataTable
                rows={labelAudit.rows}
                id={(r) => r.id}
                columns={[
                  { key: "tag", label: "Label", value: (r) => r.tag },
                  { key: "unit", label: "Unit", value: (r) => r.unit },
                  {
                    key: "sample",
                    label: "Successes / labels",
                    kind: "fact",
                    value: (r) => r.sample,
                  },
                  {
                    key: "rate",
                    label: "Historical rate",
                    kind: "fact",
                    value: (r) => r.rate,
                  },
                  {
                    key: "base",
                    label: "Matched base rate",
                    kind: "fact",
                    value: (r) => r.base,
                  },
                  {
                    key: "lift",
                    label: "Lift over base",
                    kind: "fact",
                    value: (r) => r.lift,
                  },
                  {
                    key: "volume",
                    label: "Label volume",
                    kind: "fact",
                    value: (r) => r.volume,
                  },
                  {
                    key: "followup",
                    label: "Missing outcomes",
                    value: (r) => r.followup,
                  },
                  {
                    key: "seasons",
                    label: "Successes / labels by season",
                    value: (r) => r.seasons,
                  },
                ]}
              />
              <p>
                <small>{labelAudit.baseline}</small>
              </p>
              <p>{labelAudit.scoring}</p>
              <p>
                <small>{labelAudit.limitations}</small>
              </p>
              {/* Fingerprints are unbroken identifiers; wrap this new audit line so it cannot widen the mobile page. */}
              <p style={{ overflowWrap: "anywhere" }}>
                <small>
                  Evidence binding: {labelAudit.binding.researchSHA256};
                  aggregate: {labelAudit.binding.aggregateSHA256}.
                </small>
              </p>
            </details>
            <details>
              <summary>Active label rules and parameters</summary>
              <p>{labelAudit.policy}</p>
              <DataTable
                rows={labelRules}
                id={(r) => r.id}
                columns={[
                  { key: "id", label: "Rule", value: (r) => r.id },
                  {
                    key: "positions",
                    label: "Positions",
                    value: (r) => r.positions,
                  },
                  {
                    key: "window",
                    label: "Windows / routes",
                    value: (r) => r.window,
                  },
                  {
                    key: "parameters",
                    label: "Effective parameters",
                    kind: "model",
                    value: (r) =>
                      r.parameters
                        .map(
                          (p) =>
                            `${p.id}: ${p.operator} ${p.value} ${p.unit} (${p.binding})`,
                        )
                        .join("; "),
                  },
                  {
                    key: "evidence",
                    label: "Evidence status",
                    value: (r) => r.evidence,
                  },
                ]}
              />
            </details>
          </section>
          <section className="gd-card gd-audit-card" style={{ "--i": 2 } as React.CSSProperties}>
            <div className="gd-audit-card-head">
              <h2 className="gd-h2">Replacement baseline audit</h2>
              <p className="gd-muted">
                Mean of the top three eligible available players. Hypothetical
                trades do not change these pools.
              </p>
            </div>
            <DataTable
              rows={m.pools}
              id={(p) => p.position}
              columns={[
                {
                  key: "pos",
                  label: "Position",
                  kind: "fact",
                  value: (p) => p.position,
                },
                {
                  key: "count",
                  label: "Eligible count",
                  kind: "model",
                  value: (p) => p.eligible,
                },
                {
                  key: "used",
                  label: "Pool used",
                  kind: "model",
                  value: (p) => p.candidates.length,
                },
                {
                  key: "avg",
                  label: "Mean Value PPG",
                  kind: "model",
                  value: (p) => p.value,
                },
                {
                  key: "names",
                  label: "Selected candidates",
                  value: (p) =>
                    p.candidates
                      .map((x) => `${x.name}: ${fmt(x.value)}`)
                      .join("; "),
                  // Replacement candidates expose the same stats as rostered players.
                  render: (p) =>
                    p.candidates.map((x, i) => (
                      <span key={x.id}>
                        {i > 0 && "; "}
                        <PlayerName p={x} />: {fmt(x.value)}
                      </span>
                    )),
                },
                { key: "status", label: "Status", value: (p) => p.status },
              ]}
            />
          </section>
          <section className="gd-card gd-audit-card" style={{ "--i": 3 } as React.CSSProperties}>
            <div className="gd-audit-card-head">
              <h2 className="gd-h2">Source data audit</h2>
              <p className="gd-muted">
                Only supported model tables are imported. Connections, credentials
                and workbook instructions are excluded.
              </p>
            </div>
            {m.dataset.issues.map((x, i) => (
              <p key={i} className="warning-text">
                {x}
              </p>
            ))}
            {tableNames.map((name) => (
              <details key={name}>
                <summary>
                  {name} · {m.dataset.tables[name].length} records
                </summary>
                <DataTable
                  rows={m.dataset.tables[name]}
                  id={(r) => JSON.stringify(r)}
                  columns={Object.keys(m.dataset.tables[name][0] ?? {})
                    .filter((key) => key !== "PlayerID")
                    .map((key) => ({
                      key,
                      label: key,
                      value: (r: Record<string, unknown>) => r[key],
                    }))}
                />
              </details>
            ))}
            {!m.dataset.league && <p>League sheets: not in this workbook</p>}
            {m.dataset.league?.warnings.map((warning) => <p key={warning} className="warning-text">{warning}</p>)}
            {leagueSheets.map(({ name, rows, utc }) => (
              <details key={name}>
                <summary>
                  {name} · {rows.length} records{utc ? ` · refreshed ${new Date(utc).toLocaleString()}` : ""}
                </summary>
                <DataTable
                  rows={rows}
                  id={(r) => JSON.stringify(r)}
                  columns={Object.keys(rows[0] ?? {}).map((key) => ({ key, label: key, value: (r: Record<string, unknown>) => r[key] }))}
                />
              </details>
            ))}
          </section>
        </>
      )}
    </>
  );
}
