"use client";
import { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import { useFetch } from "@/hooks/useFetch";
import {
  getAllTranscripts,
  approveTranscript,
  rejectTranscript,
  assignProofreader,
  deployTranscript,
  restartTranscriptReview,
  getProofreaders,
  getAllLocales,
  getTranscriptFirstDraft,
  getLectureFlags,
  setLectureFlag,
  saveFlagLegend,
  TranscriptFirstDraft,
  createLocale,
  deleteLocale,
  TranscriptReviewItem,
  UserSearchResult,
  LocaleInfo,
} from "@/services/video.service";
import { useAuth } from "@/context/AuthContext";
import { parseSrt } from "@/lib/srtUtils";

// ── Language pill status helpers ───────────────────────────────────────────────

type PillStatus = "deployed" | "l2submitted" | "l2assigned" | "l1assigned" | "neutral";

function getLangPillStatus(item: TranscriptReviewItem): PillStatus {
  if (item.deployed) return "deployed";
  if (item.l2ReviewSubmitted) return "l2submitted";
  if (item.level2ProofreaderId != null) return "l2assigned";
  if (item.level1ProofreaderId != null) return "l1assigned";
  return "neutral";
}

function getLangPillName(item: TranscriptReviewItem): string | null {
  if (item.deployed) return null;
  const name = item.level2ProofreaderId != null
    ? item.level2ProofreaderName
    : item.level1ProofreaderId != null
    ? item.level1ProofreaderName
    : null;
  return name?.split(" ")[0] ?? null;
}

const PILL_STYLE: Record<PillStatus, string> = {
  deployed:    "border-green-500/40 bg-green-500/15 text-green-400",
  l2submitted: "border-blue-500/40 bg-blue-500/15 text-blue-400",
  l2assigned:  "border-orange-600/50 bg-orange-600/20 text-orange-300",
  l1assigned:  "border-orange-400/40 bg-orange-400/10 text-orange-400",
  neutral:     "border-gray-700 bg-gray-800/80 text-gray-500",
};

// ── Timeline Editor progress ("✓ reviewed / total") ───────────────────────────

/** reviewed is null when the draft was saved without marks (before 18 Nov 2026, or restored by an admin): not known */
type ReviewProgress = { level: 1 | 2; name: string | null; reviewed: number | null; total: number };

/** How many lines ("timestamps") a level's proofreader has reviewed in Timeline Editor Mode. */
function levelProgress(item: TranscriptReviewItem, level: 1 | 2): ReviewProgress | null {
  const total = level === 1 ? item.l1LineCount : item.l2LineCount;
  if (total == null) return null;
  return {
    level,
    name: level === 1 ? item.level1ProofreaderName : item.level2ProofreaderName,
    reviewed: (level === 1 ? item.l1ReviewedCount : item.l2ReviewedCount) ?? null,
    total,
  };
}

function progressText(p: ReviewProgress): string {
  return p.reviewed == null ? "✓ not recorded" : `✓ ${p.reviewed}/${p.total}`;
}

/** Progress of whoever is proofreading this language now; null when nobody is (or it's done). */
function activeProgress(item: TranscriptReviewItem): ReviewProgress | null {
  // Uses the approval stage, not `deployed`: a deployed lecture can be in a new review cycle
  if (item.approvalStatus === "LEVEL1_APPROVED" && item.level2ProofreaderId != null) return levelProgress(item, 2);
  if (item.approvalStatus === "DRAFT" && item.level1ProofreaderId != null) return levelProgress(item, 1);
  return null;
}

function progressTitle(p: ReviewProgress): string {
  const who = `${p.name ?? "The proofreader"} (L${p.level})`;
  if (p.reviewed == null) {
    return `${who}: no ✓ marks are stored with this draft (${p.total} timestamps). It was saved before the website kept the marks (18 Nov 2026), or restored by an admin. The text changes are saved; only the count of reviewed timestamps is not known.`;
  }
  return `${who} has reviewed ${p.reviewed} of ${p.total} timestamps in Timeline Editor Mode`;
}

function ReviewProgressBadge({ progress, prefix }: { progress: ReviewProgress; prefix?: string }) {
  const known = progress.reviewed != null;
  const done = known && progress.reviewed! >= progress.total;
  return (
    <span
      title={progressTitle(progress)}
      className={`text-[10px] px-1.5 py-0.5 rounded border font-medium tabular-nums whitespace-nowrap ${
        !known
          ? "bg-white/5 border-white/15 text-gray-400"
          : done
          ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
          : "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
      }`}
    >
      {prefix && <span className="opacity-70 mr-1">{prefix}</span>}
      {progressText(progress)}
    </span>
  );
}

// ── L1/L2 button status helpers ──────────────────────────────────────────────

type LevelStatus = "approved" | "submitted" | "assigned" | "neutral";

function getL1Status(item: TranscriptReviewItem): LevelStatus {
  if (item.approvalStatus === "LEVEL1_APPROVED" || item.approvalStatus === "APPROVED") return "approved";
  if (item.l1ReviewSubmitted) return "submitted";
  if (item.level1ProofreaderId != null) return "assigned";
  return "neutral";
}

function getL2Status(item: TranscriptReviewItem): LevelStatus {
  if (item.approvalStatus === "APPROVED") return "approved";
  if (item.l2ReviewSubmitted) return "submitted";
  if (item.level2ProofreaderId != null) return "assigned";
  return "neutral";
}

const LEVEL_BUTTON_STYLE: Record<LevelStatus, string> = {
  approved:  "bg-green-500/20 border-green-500/50 text-green-300 hover:bg-green-500/30",
  submitted: "bg-green-500/10 border-green-500/30 text-green-400 hover:bg-green-500/20",
  assigned:  "bg-orange-500/15 border-orange-500/40 text-orange-400 hover:bg-orange-500/25",
  neutral:   "bg-gray-800 border-gray-700 text-gray-500 hover:border-gray-600 hover:text-gray-400",
};

// ── Category grouping ─────────────────────────────────────────────────────────

type Category = "A" | "B" | "C" | "D";

const CATEGORY_META: Record<Category, { label: string; description: string; color: string; dot: string }> = {
  A: { label: "A — L2 Stage",        description: "L1 approved · Needs L2 assignment or in L2 review",  color: "text-purple-300", dot: "bg-purple-400" },
  B: { label: "B — L1 In Progress",  description: "L1 assigned · Awaiting submission",                  color: "text-orange-300", dot: "bg-orange-400" },
  C: { label: "C — Unassigned",      description: "No proofreader assigned yet",                        color: "text-gray-400",   dot: "bg-gray-500"  },
  D: { label: "D — Deployed",        description: "Live on the app",                                    color: "text-green-400",  dot: "bg-green-500" },
};

function getGroupCategory(items: TranscriptReviewItem[]): Category {
  const en = items.find((i) => i.localeCode === "en") ?? items[0];
  if (!en) return "C";
  // Cleanly deployed with no active review cycle
  if (en.deployed && en.approvalStatus === "APPROVED") return "D";
  // Active review (including post-deployment restart cycles)
  if (en.approvalStatus === "LEVEL1_APPROVED" || en.approvalStatus === "APPROVED" || en.level2ProofreaderId != null) return "A";
  if (en.level1ProofreaderId != null) return "B";
  // Deployed but restarted with no proofreader yet assigned
  if (en.deployed) return "D";
  return "C";
}

// ── Main panel ────────────────────────────────────────────────────────────────

type ModalState = { item: TranscriptReviewItem; level: 1 | 2 } | null;

export default function TranscriptReviewPanel() {
  const { isParentAdmin, isAdmin, isTranscriptAdmin } = useAuth();

  const transcriptFn = useCallback(() => getAllTranscripts(), []);
  const { data: items, loading, setData } = useFetch<TranscriptReviewItem[]>(transcriptFn);

  const [modal, setModal] = useState<ModalState>(null);
  const [acting, setActing] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [showAddLang, setShowAddLang] = useState(false);

  // Internal lecture flags (admin only)
  const [flags, setFlags] = useState<Record<string, string>>({});
  const [legend, setLegend] = useState<Record<string, string>>({});
  const [showLegend, setShowLegend] = useState(false);
  const [flagFilter, setFlagFilter] = useState<string | null>(null);

  useEffect(() => {
    getLectureFlags()
      .then((d) => { setFlags(d.flags ?? {}); setLegend(d.legend ?? {}); })
      .catch(() => {});
  }, []);

  const handleSetFlag = async (videoId: number, color: string | null) => {
    const prev = flags;
    setFlags((f) => {
      const next = { ...f };
      if (color) next[videoId] = color; else delete next[videoId];
      return next;
    });
    try {
      await setLectureFlag(videoId, color);
    } catch {
      setFlags(prev);
      setError("Could not update flag. Please try again.");
    }
  };

  const updateItem = (updated: TranscriptReviewItem) =>
    setData((prev) => (prev ?? []).map((t) => (t.id === updated.id ? updated : t)));

  const handleApprove = async (item: TranscriptReviewItem) => {
    setActing(item.id);
    setError("");
    try {
      updateItem(await approveTranscript(item.id));
    } catch {
      setError("Approval failed. Please try again.");
    } finally {
      setActing(null);
    }
  };

  const handleReject = async (item: TranscriptReviewItem) => {
    setActing(item.id);
    setError("");
    try {
      updateItem(await rejectTranscript(item.id));
    } catch {
      setError("Reset failed. Please try again.");
    } finally {
      setActing(null);
    }
  };

  const handleDeploy = async (item: TranscriptReviewItem) => {
    setActing(item.id);
    setError("");
    try {
      updateItem(await deployTranscript(item.id));
    } catch {
      setError("Deploy failed. Please try again.");
    } finally {
      setActing(null);
    }
  };

  const handleRestartReview = async (item: TranscriptReviewItem) => {
    setActing(item.id);
    setError("");
    try {
      updateItem(await restartTranscriptReview(item.id));
    } catch {
      setError("Restart failed. Please try again.");
    } finally {
      setActing(null);
    }
  };

  const handleAssign = async (transcriptId: number, userId: number | null, level: 1 | 2) => {
    setError("");
    try {
      updateItem(await assignProofreader(transcriptId, userId, level));
      setModal(null);
    } catch {
      setError("Assignment failed. Please try again.");
    }
  };

  const list = items ?? [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">Transcript Review</h2>
            <p className="text-xs text-gray-500 mt-1">
              {isParentAdmin || isTranscriptAdmin
                ? "Assign proofreaders, approve transcripts, and deploy."
                : "Assign proofreaders and give Level 1 approval."}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
          {/* Flag meanings button */}
          <button
            onClick={() => setShowLegend(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-700 text-gray-300 bg-gray-800/60 hover:bg-gray-700/60 transition-colors flex-shrink-0"
          >
            <FlagIcon className="w-3.5 h-3.5" />
            Flags
          </button>
          {/* Manage Languages button */}
          <button
            onClick={() => setShowAddLang(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-purple-500/40 text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 transition-colors flex-shrink-0"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5">
              <path d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z" />
            </svg>
            Manage Languages
          </button>
          </div>
        </div>
        {/* Legend — own row, wraps naturally */}
        <div className="flex items-center gap-3 text-[10px] text-gray-500 flex-wrap">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm border border-gray-700 bg-gray-800" />Unassigned</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm border border-orange-400/40 bg-orange-400/10" />L1</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm border border-orange-600/50 bg-orange-600/20" />L2</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm border border-blue-500/40 bg-blue-500/15" />Submitted</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm border border-green-500/40 bg-green-500/15" />Deployed</span>
        </div>
      </div>

      {/* Flag filter chips — only flags in use */}
      {Object.keys(flags).length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-gray-500 uppercase tracking-wide mr-1">Flags</span>
          {FLAG_COLORS.filter((c) => Object.values(flags).includes(c)).map((c) => {
            const count = Object.values(flags).filter((v) => v === c).length;
            const active = flagFilter === c;
            return (
              <button
                key={c}
                onClick={() => setFlagFilter(active ? null : c)}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                  active ? "border-gray-400 bg-gray-700 text-white" : "border-gray-700 text-gray-400 hover:bg-gray-800"
                }`}
              >
                <FlagIcon className={`w-3 h-3 ${FLAG_TEXT[c]}`} filled />
                {legend[c] || c}
                <span className="text-gray-500">{count}</span>
              </button>
            );
          })}
          {flagFilter && (
            <button onClick={() => setFlagFilter(null)} className="text-[11px] text-gray-500 hover:text-gray-300 ml-1">
              Clear
            </button>
          )}
        </div>
      )}

      {error && <p className="text-red-400 text-sm">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : list.length === 0 ? (
        <div className="text-center py-20 text-gray-600">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor" className="w-12 h-12 mx-auto mb-3">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
          </svg>
          <p className="text-sm">No transcripts found.</p>
        </div>
      ) : (() => {
        // Group items by videoId, then bucket video groups into categories A–D
        const videoGroups = Object.values(
          list.reduce<Record<number, TranscriptReviewItem[]>>((acc, item) => {
            (acc[item.videoId] ??= []).push(item);
            return acc;
          }, {})
        );
        const buckets: Record<Category, TranscriptReviewItem[][]> = { A: [], B: [], C: [], D: [] };
        for (const group of videoGroups) {
          if (flagFilter && flags[group[0].videoId] !== flagFilter) continue;
          buckets[getGroupCategory(group)].push(group);
        }

        return (
          <div className="space-y-6">
            {(["A", "B", "C", "D"] as Category[]).map((cat) => {
              const groups = buckets[cat];
              if (groups.length === 0) return null;
              const meta = CATEGORY_META[cat];
              return (
                <section key={cat} className="space-y-2">
                  {/* Category header */}
                  <div className="flex items-center gap-2 px-1 pb-1 border-b border-gray-800">
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${meta.dot}`} />
                    <span className={`text-xs font-bold tracking-wide ${meta.color}`}>{meta.label}</span>
                    <span className="text-[11px] text-gray-600">{meta.description}</span>
                    <span className="ml-auto text-[11px] text-gray-600">{groups.length}</span>
                  </div>
                  {/* Video groups */}
                  {groups.map((group) => (
                    <VideoGroup
                      key={group[0].videoId}
                      items={group}
                      isParentAdmin={isParentAdmin}
                      isAdmin={isAdmin}
                      isTranscriptAdmin={isTranscriptAdmin}
                      acting={acting}
                      onOpenModal={(item, level) => setModal({ item, level })}
                      onApprove={handleApprove}
                      onReject={handleReject}
                      onDeploy={handleDeploy}
                      onRestartReview={handleRestartReview}
                      flagColor={flags[group[0].videoId] ?? null}
                      legend={legend}
                      onSetFlag={(color) => handleSetFlag(group[0].videoId, color)}
                    />
                  ))}
                </section>
              );
            })}
          </div>
        );
      })()}

      {/* Assignment modal */}
      {modal && (
        <AssignModal
          item={modal.item}
          level={modal.level}
          isParentAdmin={isParentAdmin}
          isAdmin={isAdmin}
          isTranscriptAdmin={isTranscriptAdmin}
          onAssign={(userId) => handleAssign(modal.item.id, userId, modal.level)}
          onApprove={() => { handleApprove(modal.item); setModal(null); }}
          onReject={() => { handleReject(modal.item); setModal(null); }}
          onClose={() => setModal(null)}
        />
      )}

      {/* Manage Languages modal */}
      {showLegend && (
        <FlagLegendModal
          legend={legend}
          onSaved={(l) => setLegend(l)}
          onClose={() => setShowLegend(false)}
        />
      )}

      {showAddLang && (
        <ManageLanguagesModal onClose={() => setShowAddLang(false)} />
      )}
    </div>
  );
}

// ── Level button ──────────────────────────────────────────────────────────────

function LevelButton({
  label, status, proofreaderName, approvedByName, progress, onClick,
}: {
  label: string;
  status: LevelStatus;
  proofreaderName: string | null;
  approvedByName: string | null;
  /** Timeline Editor progress, shown while this level is being proofread or awaits approval */
  progress?: ReviewProgress | null;
  onClick: () => void;
}) {
  const firstName = (name: string | null) => name?.split(" ")[0] ?? null;
  // Always show the proofreader who did the work, not the admin who approved
  const displayName = firstName(proofreaderName);

  const title =
    status === "approved"   ? `${label} approved by ${approvedByName ?? proofreaderName ?? "—"}`
    : status === "submitted" ? `${label} submitted by ${proofreaderName ?? "—"} — awaiting admin approval`
    : status === "assigned"  ? `${label} assigned to ${proofreaderName ?? "—"}`
    : `Assign ${label} proofreader`;
  const showProgress = progress && (status === "assigned" || status === "submitted");

  return (
    <button
      onClick={onClick}
      title={title}
      className={`flex flex-col items-center px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors flex-shrink-0 min-w-[36px] ${LEVEL_BUTTON_STYLE[status]}`}
    >
      <span className="flex items-center gap-1">
        {status === "approved" || status === "submitted" ? (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
            <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
          </svg>
        ) : status === "assigned" ? (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
            <path d="M10 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.465 14.493a1.23 1.23 0 0 0 .41 1.412A9.957 9.957 0 0 0 10 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 0 0-13.074.003Z" />
          </svg>
        ) : (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
            <path d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z" />
          </svg>
        )}
        {label}
      </span>
      {displayName && (
        <span className="text-[9px] truncate max-w-[52px] font-normal leading-tight mt-0.5 opacity-80">
          {displayName}
        </span>
      )}
      {showProgress && (
        <span title={progressTitle(progress)} className={`text-[9px] font-normal leading-tight mt-0.5 tabular-nums ${progress.reviewed == null ? "text-gray-400" : "text-emerald-400"}`}>
          {progressText(progress)}
        </span>
      )}
    </button>
  );
}

// ── Video group (expandable) ──────────────────────────────────────────────────

type VideoGroupProps = {
  items: TranscriptReviewItem[];
  isParentAdmin: boolean;
  isAdmin: boolean;
  isTranscriptAdmin: boolean;
  acting: number | null;
  onOpenModal: (item: TranscriptReviewItem, level: 1 | 2) => void;
  onApprove: (item: TranscriptReviewItem) => void;
  onReject: (item: TranscriptReviewItem) => void;
  onDeploy: (item: TranscriptReviewItem) => void;
  onRestartReview: (item: TranscriptReviewItem) => void;
  flagColor: string | null;
  legend: Record<string, string>;
  onSetFlag: (color: string | null) => void;
};

function VideoGroup({ items, isParentAdmin, isAdmin, isTranscriptAdmin, acting, onOpenModal, onApprove, onReject, onDeploy, onRestartReview, flagColor, legend, onSetFlag }: VideoGroupProps) {
  const [showFlagPicker, setShowFlagPicker] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [selectedLocale, setSelectedLocale] = useState<string | null>(null);

  const first = items[0];
  const selectedItem = selectedLocale ? items.find((i) => i.localeCode === selectedLocale) : null;

  // Count statuses for the summary badges
  const deployedCount = items.filter((i) => i.deployed).length;
  const approvedCount = items.filter((i) => i.approvalStatus === "APPROVED" && !i.deployed).length;

  return (
    <div className={`rounded-xl border overflow-hidden transition-colors ${
      deployedCount === items.length && items.length > 0 ? "border-green-500/20" : "border-gray-800"
    } bg-gray-900/60`}>
      {/* Video header row — click to expand */}
      <div className="flex items-center hover:bg-gray-800/30 transition-colors">
      <button
        onClick={() => { setExpanded(!expanded); if (expanded) setSelectedLocale(null); }}
        className="flex-1 min-w-0 flex items-center gap-3 p-3 text-left"
      >
        {/* Expand chevron */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className={`w-4 h-4 text-gray-500 flex-shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
        >
          <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.168 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z" clipRule="evenodd" />
        </svg>

        {/* Thumbnail */}
        {first.videoThumbnailUrl ? (
          <img src={first.videoThumbnailUrl} alt={first.videoTitle} className="w-12 h-9 object-cover rounded-lg flex-shrink-0" />
        ) : (
          <div className="w-12 h-9 rounded-lg bg-gray-800 flex-shrink-0" />
        )}

        {/* Title + summary */}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-gray-100 truncate leading-tight">{first.videoTitle}</p>
          <div className="flex items-center gap-x-2 gap-y-1 mt-0.5 flex-wrap">
            <span className="text-[10px] text-gray-600 font-mono">ID: {first.videoId}</span>
            <span className="text-[11px] text-gray-500">
              {items.length} language{items.length !== 1 ? "s" : ""}
            </span>
            {deployedCount > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-500/15 border border-green-500/30 text-green-400 font-medium">
                {deployedCount} deployed
              </span>
            )}
            {approvedCount > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-blue-400 font-medium">
                {approvedCount} approved
              </span>
            )}
            {/* Timestamps reviewed so far by the proofreader working on each language */}
            {items.map((i) => {
              const progress = activeProgress(i);
              if (!progress) return null;
              return (
                <ReviewProgressBadge
                  key={i.id}
                  progress={progress}
                  prefix={items.length > 1 ? `${i.localeCode.toUpperCase()} L${progress.level}` : `L${progress.level}`}
                />
              );
            })}
          </div>
        </div>

        {/* Language pills preview (collapsed) */}
        {!expanded && (
          <div className="flex items-center gap-1 flex-wrap flex-shrink-0 max-w-[100px]">
            {items.map((i) => {
              const pillStatus = getLangPillStatus(i);
              const name = getLangPillName(i);
              return (
                <div
                  key={i.id}
                  className={`flex flex-col items-center px-1.5 py-0.5 rounded border font-medium min-w-[28px] ${PILL_STYLE[pillStatus]}`}
                >
                  <span className="text-[10px] leading-tight">{i.localeCode.toUpperCase()}</span>
                  {name && (
                    <span className="text-[8px] font-normal leading-tight opacity-80 truncate max-w-[40px]">{name}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </button>
        {/* Internal flag */}
        <button
          onClick={() => setShowFlagPicker(true)}
          title={flagColor ? `Flag: ${legend[flagColor] || flagColor}` : "Add flag"}
          className={`mr-1.5 p-1.5 rounded-lg border transition-colors flex-shrink-0 ${
            flagColor ? "border-gray-700 bg-gray-800/60" : "border-transparent text-gray-600 hover:text-gray-400 hover:bg-gray-800/60"
          }`}
        >
          <FlagIcon className={`w-4 h-4 ${flagColor ? FLAG_TEXT[flagColor] ?? "" : ""}`} filled={!!flagColor} />
        </button>

        {/* Preview first draft */}
        <button
          onClick={() => setShowPreview(true)}
          title="Preview first draft (as uploaded)"
          className="flex items-center gap-1 mr-3 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-gray-700 bg-gray-800/60 text-gray-300 hover:bg-gray-700/60 transition-colors flex-shrink-0"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
            <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
            <path fillRule="evenodd" d="M.664 10.59a1.651 1.651 0 0 1 0-1.186A10.004 10.004 0 0 1 10 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0 1 10 17c-4.257 0-7.893-2.66-9.336-6.41Z" clipRule="evenodd" />
          </svg>
          Preview
        </button>
      </div>

      {showFlagPicker && (
        <FlagPickerModal
          title={items[0].videoTitle}
          current={flagColor}
          legend={legend}
          onPick={(c) => { onSetFlag(c); setShowFlagPicker(false); }}
          onClose={() => setShowFlagPicker(false)}
        />
      )}

      {showPreview && (
        <FirstDraftPreviewModal items={items} onClose={() => setShowPreview(false)} />
      )}

      {/* Expanded: language tabs + transcript details */}
      {expanded && (
        <div className="border-t border-gray-800">
          {/* Language tabs */}
          <div className="flex items-center gap-1.5 px-4 py-2.5 bg-gray-900/80 flex-wrap">
            {items.map((i) => {
              const isActive = selectedLocale === i.localeCode;
              const pillStatus = getLangPillStatus(i);
              const name = getLangPillName(i);
              return (
                <button
                  key={i.id}
                  onClick={() => setSelectedLocale(isActive ? null : i.localeCode)}
                  className={`flex flex-col items-center px-3 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    isActive
                      ? "border-orange-500/50 bg-orange-500/15 text-orange-300"
                      : `${PILL_STYLE[pillStatus]} hover:opacity-80`
                  }`}
                >
                  <span>{i.localeName}</span>
                  {!isActive && name && (
                    <span className="text-[9px] font-normal leading-tight opacity-70">{name}</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Selected language transcript details */}
          {selectedItem && (
            <TranscriptRow
              item={selectedItem}
              isParentAdmin={isParentAdmin}
              isAdmin={isAdmin}
              isTranscriptAdmin={isTranscriptAdmin}
              acting={acting === selectedItem.id}
              onOpenModal={(level) => onOpenModal(selectedItem, level)}
              onApprove={() => onApprove(selectedItem)}
              onReject={() => onReject(selectedItem)}
              onDeploy={() => onDeploy(selectedItem)}
              onRestartReview={() => onRestartReview(selectedItem)}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Transcript row ────────────────────────────────────────────────────────────

type RowProps = {
  item: TranscriptReviewItem;
  isParentAdmin: boolean;
  isAdmin: boolean;
  isTranscriptAdmin: boolean;
  acting: boolean;
  onOpenModal: (level: 1 | 2) => void;
  onApprove: () => void;
  onReject: () => void;
  onDeploy: () => void;
  onRestartReview: () => void;
};

function TranscriptRow({ item, isParentAdmin, isTranscriptAdmin, acting, onOpenModal, onApprove, onReject, onDeploy, onRestartReview }: RowProps) {
  const [confirmRestart, setConfirmRestart] = useState(false);
  const l1Status = getL1Status(item);
  const l2Status = getL2Status(item);
  const canApproveL1 = item.approvalStatus === "DRAFT";
  const canApproveFinal = item.approvalStatus === "LEVEL1_APPROVED" && (isParentAdmin || isTranscriptAdmin);
  const canReset = item.approvalStatus !== "DRAFT" && isParentAdmin;
  const canDeploy = item.approvalStatus === "APPROVED" && !item.deployed && (isParentAdmin || isTranscriptAdmin);
  const canRestartReview = item.deployed && isParentAdmin;

  const hasHistory = item.level1ProofreaderName || item.level2ProofreaderName ||
    item.level1ApprovedByName || item.finalApprovedByName || item.deployed;

  return (
    <div className="border-t border-gray-800">
      <div className="flex items-center gap-2 px-3 py-3 flex-wrap">
        {/* Status info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400 font-medium">{item.localeName}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
              item.deployed
                ? "bg-green-500/15 border border-green-500/30 text-green-400"
                : item.approvalStatus === "APPROVED"
                ? "bg-blue-500/15 border border-blue-500/30 text-blue-400"
                : item.approvalStatus === "LEVEL1_APPROVED"
                ? "bg-yellow-500/15 border border-yellow-500/30 text-yellow-400"
                : "bg-gray-800 border border-gray-700 text-gray-500"
            }`}>
              {item.deployed ? "Deployed" : item.approvalStatus === "APPROVED" ? "Approved" : item.approvalStatus === "LEVEL1_APPROVED" ? "L1 Approved" : "Draft"}
            </span>
          </div>
        </div>

        {/* L1 button */}
        <LevelButton
          label="L1"
          status={l1Status}
          proofreaderName={item.level1ProofreaderName}
          approvedByName={item.level1ApprovedByName}
          progress={levelProgress(item, 1)}
          onClick={() => onOpenModal(1)}
        />

        {/* L2 button */}
        <LevelButton
          label="L2"
          status={l2Status}
          proofreaderName={item.level2ProofreaderName}
          approvedByName={item.finalApprovedByName}
          progress={levelProgress(item, 2)}
          onClick={() => onOpenModal(2)}
        />

        {/* Review Edits link — shown when L1 or L2 submitted their work */}
        {(item.l1ReviewSubmitted || item.l2ReviewSubmitted) && !item.deployed && (
          <Link
            href={`/admin/review?id=${item.id}`}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-blue-500/30 bg-blue-500/10 text-blue-400 hover:bg-blue-500/20 transition-colors flex-shrink-0"
            title="Open transcript editor to review submitted edits"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
              <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
              <path fillRule="evenodd" d="M.664 10.59a1.651 1.651 0 0 1 0-1.186A10.004 10.004 0 0 1 10 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0 1 10 17c-4.257 0-7.893-2.66-9.336-6.41Z" clipRule="evenodd" />
            </svg>
            Review{item.l2ReviewSubmitted ? " L2" : " L1"}
          </Link>
        )}

        {/* Edit history: every editor session, step by step, restorable */}
        <Link
          href={`/admin/history?id=${item.id}`}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-gray-700 text-gray-300 hover:border-gray-500 transition-colors flex-shrink-0"
          title="Edit history: who did what, and restore any earlier version"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
            <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z" clipRule="evenodd" />
          </svg>
          History
        </Link>

        {/* Approve / Reset / Deploy actions */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {canApproveL1 && (
            <button
              onClick={onApprove}
              disabled={acting}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-blue-500/30 text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 transition-colors disabled:opacity-50"
            >
              {acting ? <Spinner color="blue" /> : "Approve L1"}
            </button>
          )}
          {canApproveFinal && (
            <button
              onClick={onApprove}
              disabled={acting}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-green-500/30 text-green-400 bg-green-500/10 hover:bg-green-500/20 transition-colors disabled:opacity-50"
            >
              {acting ? <Spinner color="green" /> : "Final ✦"}
            </button>
          )}
          {canReset && (
            <button
              onClick={onReject}
              disabled={acting}
              className="px-2.5 py-1.5 rounded-lg text-[11px] border border-red-500/25 text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50"
            >
              {acting ? <Spinner color="red" /> : "Reset"}
            </button>
          )}
          {canDeploy && (
            <button
              onClick={onDeploy}
              disabled={acting}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-emerald-500/40 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
            >
              {acting ? <Spinner color="green" /> : "Deploy ↑"}
            </button>
          )}
          {item.deployed && !canRestartReview && (
            <span className="flex items-center gap-1 text-[11px] text-emerald-500 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          )}
          {canRestartReview && !confirmRestart && (
            <button
              onClick={() => setConfirmRestart(true)}
              title="Restart proofreading (keeps current live version)"
              className="flex items-center gap-1 text-[11px] text-emerald-500 font-medium hover:text-emerald-400 hover:underline transition-colors"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </button>
          )}
          {confirmRestart && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-gray-400">Re-proof while keeping live?</span>
              <button
                onClick={() => { setConfirmRestart(false); onRestartReview(); }}
                disabled={acting}
                className="px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
              >
                Yes
              </button>
              <button
                onClick={() => setConfirmRestart(false)}
                className="px-2 py-0.5 rounded text-[10px] text-gray-500 hover:text-gray-300 transition-colors"
              >
                No
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Audit trail */}
      {hasHistory && (
        <div className="px-4 pb-3 pt-0.5">
          <p className="text-[10px] text-gray-600 uppercase tracking-widest mb-2 font-medium">History</p>
          <div className="space-y-1.5">
            {item.level1ProofreaderName && (
              <AuditEntry
                label="L1 allotted to"
                name={item.level1ProofreaderName}
                date={item.l1AssignedAt}
                color="orange"
              />
            )}
            {item.l1ReviewSubmitted && (
              <AuditEntry
                label="L1 submitted by"
                name={item.level1ProofreaderName}
                date={item.l1SubmittedAt}
                color="orange"
              />
            )}
            {item.level1ApprovedByName && (
              <AuditEntry
                label="L1 approved by"
                name={item.level1ApprovedByName}
                date={item.l1ApprovedAt}
                color="blue"
              />
            )}
            {item.level2ProofreaderName && (
              <AuditEntry
                label="L2 allotted to"
                name={item.level2ProofreaderName}
                date={item.l2AssignedAt}
                color="orange"
              />
            )}
            {item.l2ReviewSubmitted && (
              <AuditEntry
                label="L2 submitted by"
                name={item.level2ProofreaderName}
                date={item.l2SubmittedAt}
                color="blue"
              />
            )}
            {item.finalApprovedByName && (
              <AuditEntry
                label="Final approved by"
                name={item.finalApprovedByName}
                date={item.l2ApprovedAt}
                color="blue"
              />
            )}
            {item.deployed && (
              <AuditEntry
                label="Deployed"
                date={item.deployedAt}
                color="green"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Assignment modal ──────────────────────────────────────────────────────────

type ModalProps = {
  item: TranscriptReviewItem;
  level: 1 | 2;
  isParentAdmin: boolean;
  isAdmin: boolean;
  isTranscriptAdmin: boolean;
  onAssign: (userId: number | null) => void;
  onApprove: () => void;
  onReject: () => void;
  onClose: () => void;
};

function AssignModal({ item, level, isParentAdmin, isAdmin, isTranscriptAdmin, onAssign, onApprove, onReject, onClose }: ModalProps) {
  const [locales, setLocales] = useState<LocaleInfo[]>([]);
  const [selectedLocale, setSelectedLocale] = useState<string | null>(null);
  const [proofreaders, setProofreaders] = useState<UserSearchResult[]>([]);
  const [loadingLocales, setLoadingLocales] = useState(true);
  const [loadingProofreaders, setLoadingProofreaders] = useState(false);
  const [search, setSearch] = useState("");

  // Load available languages on mount
  useEffect(() => {
    let cancelled = false;
    getAllLocales()
      .then((data) => { if (!cancelled) { setLocales(data); setLoadingLocales(false); } })
      .catch(() => { if (!cancelled) setLoadingLocales(false); });
    return () => { cancelled = true; };
  }, []);

  // When a language is selected, fetch proofreaders for that language
  useEffect(() => {
    if (!selectedLocale) { setProofreaders([]); return; }
    setSearch("");
    let cancelled = false;
    setLoadingProofreaders(true);
    getProofreaders(selectedLocale).then((data) => {
      if (!cancelled) { setProofreaders(data); setLoadingProofreaders(false); }
    }).catch(() => {
      if (!cancelled) setLoadingProofreaders(false);
    });
    return () => { cancelled = true; };
  }, [selectedLocale]);

  const currentProofreaderId = level === 1 ? item.level1ProofreaderId : item.level2ProofreaderId;
  const currentProofreaderName = level === 1 ? item.level1ProofreaderName : item.level2ProofreaderName;

  const canApproveHere =
    (level === 1 && item.approvalStatus === "DRAFT") ||
    (level === 2 && item.approvalStatus === "LEVEL1_APPROVED" && (isParentAdmin || isTranscriptAdmin));
  const canReset = item.approvalStatus !== "DRAFT" && isParentAdmin;

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-40 bg-black/70" onClick={onClose} />

      {/* Modal */}
      <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 max-w-sm mx-auto bg-[#111] border border-gray-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
          <div>
            <p className="text-sm font-semibold text-white">
              Level {level} Proofreader
            </p>
            <p className="text-xs text-gray-500 truncate mt-0.5">{item.videoTitle} · {item.localeName}</p>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Current assignment */}
          {currentProofreaderName && (
            <div className="flex items-center justify-between p-3 rounded-xl bg-orange-500/10 border border-orange-500/20">
              <div>
                <p className="text-xs text-gray-500">Currently assigned</p>
                <p className="text-sm text-orange-300 font-medium">{currentProofreaderName}</p>
              </div>
              <button
                onClick={() => onAssign(null)}
                className="text-xs text-red-400 border border-red-500/30 px-2.5 py-1 rounded-lg hover:bg-red-500/10 transition-colors"
              >
                Clear
              </button>
            </div>
          )}

          {/* Step 1: Language selection */}
          <div className="space-y-2">
            <p className="text-xs text-gray-500 uppercase tracking-wide">1. Select language</p>
            {loadingLocales ? (
              <div className="flex items-center justify-center py-4">
                <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {locales.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => setSelectedLocale(l.code)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      selectedLocale === l.code
                        ? "border-purple-500/50 bg-purple-500/20 text-purple-300"
                        : "border-gray-700 bg-gray-800 text-gray-400 hover:border-gray-600"
                    }`}
                  >
                    {l.name}
                  </button>
                ))}
                {locales.length === 0 && (
                  <p className="text-xs text-gray-600">No languages configured. Add languages via Manage Languages.</p>
                )}
              </div>
            )}
          </div>

          {/* Step 2: Proofreader list (only after language is selected) */}
          {selectedLocale && (
            <div className="space-y-2">
              <p className="text-xs text-gray-500 uppercase tracking-wide">2. Select proofreader</p>
              {loadingProofreaders ? (
                <div className="flex items-center justify-center py-6">
                  <div className="w-5 h-5 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : proofreaders.length === 0 ? (
                <div className="text-center py-4 text-gray-600">
                  <p className="text-sm">No proofreaders for this language.</p>
                  <p className="text-xs mt-1 text-gray-700">Assign this language to proofreaders in the Users tab.</p>
                </div>
              ) : (
                <>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name or email…"
                    className="w-full px-3 py-2 rounded-xl bg-gray-900 border border-gray-700 text-sm text-gray-200 placeholder-gray-600 outline-none focus:border-gray-500 transition-colors"
                  />
                {(() => {
                    const q = search.toLowerCase();
                    const filtered = proofreaders.filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
                    if (filtered.length === 0) return <p className="text-xs text-gray-600 py-2 text-center">No results for "{search}"</p>;
                    return null;
                  })()}
                <div className="max-h-44 overflow-y-auto space-y-1.5 mt-1.5">
                  {proofreaders.filter((u) => {
                    const q = search.toLowerCase();
                    return !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                  }).map((u) => (
                    <button
                      key={u.id}
                      onClick={() => onAssign(u.id)}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-xl border transition-colors text-left ${
                        currentProofreaderId === u.id
                          ? "border-orange-500/40 bg-orange-500/10"
                          : "border-gray-800 bg-gray-900 hover:border-gray-700"
                      }`}
                    >
                      {u.avatarUrl ? (
                        <img src={u.avatarUrl} alt={u.name} className="w-7 h-7 rounded-full object-cover flex-shrink-0" />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-gray-700 flex items-center justify-center flex-shrink-0">
                          <span className="text-xs font-medium text-gray-300">{u.name.charAt(0).toUpperCase()}</span>
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-gray-100 truncate leading-tight">{u.name}</p>
                        <p className="text-xs text-gray-500 truncate">{u.email}</p>
                      </div>
                      {currentProofreaderId === u.id && (
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 text-orange-400 flex-shrink-0">
                          <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
                        </svg>
                      )}
                    </button>
                  ))}
                </div>
                </>
              )}
            </div>
          )}

          {/* Approval actions */}
          {(canApproveHere || canReset) && (
            <div className="border-t border-gray-800 pt-3 flex gap-2">
              {canApproveHere && (
                <button
                  onClick={onApprove}
                  className={`flex-1 py-2 rounded-xl text-xs font-medium border transition-colors ${
                    level === 1
                      ? "bg-blue-500/10 border-blue-500/30 text-blue-400 hover:bg-blue-500/20"
                      : "bg-green-500/10 border-green-500/30 text-green-400 hover:bg-green-500/20"
                  }`}
                >
                  {level === 1 ? "Approve Level 1" : "Final Approve ✦"}
                </button>
              )}
              {canReset && (
                <button
                  onClick={onReject}
                  className="px-4 py-2 rounded-xl text-xs border border-red-500/25 text-red-400 hover:bg-red-500/10 transition-colors"
                >
                  Reset to Draft
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── Manage Languages modal ───────────────────────────────────────────────────

function ManageLanguagesModal({ onClose }: { onClose: () => void }) {
  const [locales, setLocales] = useState<LocaleInfo[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    getAllLocales()
      .then((data) => { if (!cancelled) { setLocales(data); setLoadingData(false); } })
      .catch(() => { if (!cancelled) setLoadingData(false); });
    return () => { cancelled = true; };
  }, []);

  const handleCreate = async () => {
    if (!newCode.trim() || !newName.trim()) { setErr("Both code and name are required."); return; }
    setSaving(true);
    setErr("");
    try {
      const created = await createLocale(newCode.trim(), newName.trim());
      setLocales((prev) => [...prev, created]);
      setNewCode("");
      setNewName("");
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { error?: string } } };
      setErr(axiosErr?.response?.data?.error ?? "Failed to create language.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    setDeleting(id);
    setErr("");
    try {
      await deleteLocale(id);
      setLocales((prev) => prev.filter((l) => l.id !== id));
    } catch {
      setErr("Failed to delete language.");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/70" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 max-w-sm mx-auto bg-[#111] border border-gray-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
          <p className="text-sm font-semibold text-white">Manage Languages</p>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>

        <div className="p-4 space-y-4">
          {loadingData ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : (
            <>
              {/* Existing languages */}
              <div className="space-y-1.5">
                <p className="text-xs text-gray-500 uppercase tracking-wide">Current languages</p>
                {locales.length === 0 ? (
                  <p className="text-xs text-gray-600 py-2">No languages configured yet.</p>
                ) : (
                  locales.map((l) => (
                    <div key={l.id} className="flex items-center justify-between p-2.5 rounded-xl bg-gray-900 border border-gray-800">
                      <div>
                        <span className="text-sm text-gray-200">{l.name}</span>
                        <span className="text-xs text-gray-500 ml-2">({l.code})</span>
                      </div>
                      <button
                        onClick={() => handleDelete(l.id)}
                        disabled={deleting !== null}
                        className="text-xs text-red-400 border border-red-500/30 px-2 py-1 rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-50"
                      >
                        {deleting === l.id ? (
                          <div className="w-3 h-3 border border-red-400 border-t-transparent rounded-full animate-spin" />
                        ) : "Delete"}
                      </button>
                    </div>
                  ))
                )}
              </div>

              {err && <p className="text-red-400 text-xs">{err}</p>}

              {/* Add new language */}
              <div className="space-y-2 border-t border-gray-800 pt-3">
                <p className="text-xs text-gray-500 uppercase tracking-wide">Add new language</p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="Code (e.g. bn)"
                    className="w-20 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-200 px-2.5 py-2 outline-none focus:border-purple-500/50 placeholder-gray-600"
                  />
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Name (e.g. Bengali)"
                    className="flex-1 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-200 px-2.5 py-2 outline-none focus:border-purple-500/50 placeholder-gray-600"
                  />
                  <button
                    onClick={handleCreate}
                    disabled={saving}
                    className="px-3 py-2 rounded-lg text-xs font-medium border border-purple-500/40 text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 transition-colors disabled:opacity-50"
                  >
                    {saving ? (
                      <div className="w-3.5 h-3.5 border border-purple-400 border-t-transparent rounded-full animate-spin" />
                    ) : "Add"}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ── Audit entry ───────────────────────────────────────────────────────────────

function AuditEntry({ label, name, date, color = "gray" }: {
  label: string;
  name?: string | null;
  date?: string | null;
  color?: "orange" | "blue" | "green" | "gray";
}) {
  const dotColor = {
    orange: "bg-orange-500",
    blue:   "bg-blue-500",
    green:  "bg-green-500",
    gray:   "bg-gray-600",
  }[color];

  const formatted = date
    ? new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;

  return (
    <div className="flex items-start gap-2 text-[11px]">
      <span className={`w-1.5 h-1.5 rounded-full mt-1 flex-shrink-0 ${dotColor}`} />
      <span className="text-gray-500 flex-shrink-0">{label}</span>
      {name && <span className="text-gray-200 font-medium truncate">{name}</span>}
      {formatted && <span className="text-gray-600 ml-auto flex-shrink-0 pl-2">{formatted}</span>}
    </div>
  );
}

// ── Spinner helper ────────────────────────────────────────────────────────────

function Spinner({ color }: { color: "blue" | "green" | "red" }) {
  const cls = { blue: "border-blue-400", green: "border-green-400", red: "border-red-400" }[color];
  return <div className={`w-3 h-3 border border-t-transparent rounded-full animate-spin ${cls}`} />;
}

// ── First draft preview modal ─────────────────────────────────────────────────

function FirstDraftPreviewModal({ items, onClose }: { items: TranscriptReviewItem[]; onClose: () => void }) {
  const [itemId, setItemId] = useState(items[0].id);
  const item = items.find((i) => i.id === itemId) ?? items[0];
  const [data, setData] = useState<TranscriptFirstDraft | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    getTranscriptFirstDraft(item.id)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setError("Could not load the first draft."); });
    return () => { cancelled = true; };
  }, [item.id]);

  const cues = data?.srt ? parseSrt(data.srt) : [];
  const shortTime = (t: string) => t.replace(/^00:/, "").split(",")[0];

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/70" onClick={onClose} />
      <div className="fixed inset-x-4 top-[8vh] bottom-[8vh] z-50 max-w-2xl mx-auto bg-[#111] border border-gray-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-800 flex-shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">First Draft Preview</p>
            <p className="text-xs text-gray-500 truncate mt-0.5">
              {item.videoTitle} · {item.localeName}
              {cues.length > 0 && <span className="text-gray-600"> · {cues.length} lines</span>}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors flex-shrink-0">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>

        {items.length > 1 && (
          <div className="flex items-center gap-1.5 px-4 py-2 border-b border-gray-800 flex-wrap flex-shrink-0">
            {items.map((i) => (
              <button
                key={i.id}
                onClick={() => setItemId(i.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                  i.id === item.id
                    ? "border-orange-500/50 bg-orange-500/15 text-orange-300"
                    : "border-gray-700 text-gray-400 hover:bg-gray-800"
                }`}
              >
                {i.localeName}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {error ? (
            <p className="text-red-400 text-sm">{error}</p>
          ) : !data ? (
            <div className="flex items-center justify-center py-16">
              <div className="w-6 h-6 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : cues.length > 0 ? (
            <div className="space-y-2">
              {cues.map((c, idx) => (
                <div key={`${c.id}-${idx}`} className="flex gap-3">
                  <span className="text-[11px] font-mono text-orange-400/80 flex-shrink-0 pt-0.5 w-[92px]">
                    {shortTime(c.startTime)} – {shortTime(c.endTime)}
                  </span>
                  <p className="text-sm text-gray-200 whitespace-pre-wrap leading-relaxed min-w-0">{c.text}</p>
                </div>
              ))}
            </div>
          ) : data.rawTranscript?.trim() ? (
            <>
              <p className="text-[11px] text-gray-500 mb-2">No timestamps available — showing plain text.</p>
              <p className="text-sm text-gray-200 whitespace-pre-wrap leading-relaxed">{data.rawTranscript}</p>
            </>
          ) : (
            <p className="text-sm text-gray-500 text-center py-16">No transcript uploaded.</p>
          )}
        </div>
      </div>
    </>
  );
}

// ── Internal lecture flags ────────────────────────────────────────────────────

const FLAG_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "gray"] as const;

const FLAG_TEXT: Record<string, string> = {
  red: "text-red-500",
  orange: "text-orange-500",
  yellow: "text-yellow-400",
  green: "text-green-500",
  blue: "text-blue-500",
  purple: "text-purple-500",
  pink: "text-pink-500",
  gray: "text-gray-400",
};

function FlagIcon({ className = "", filled = false }: { className?: string; filled?: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor"
      fill={filled ? "currentColor" : "none"} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5" />
    </svg>
  );
}

function FlagPickerModal({ title, current, legend, onPick, onClose }: {
  title: string;
  current: string | null;
  legend: Record<string, string>;
  onPick: (color: string | null) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/70" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 max-w-sm mx-auto bg-[#111] border border-gray-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-800">
          <p className="text-sm font-semibold text-white">Flag lecture</p>
          <p className="text-xs text-gray-500 truncate mt-0.5">{title}</p>
        </div>
        <div className="p-2 max-h-[60vh] overflow-y-auto">
          {FLAG_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => onPick(c)}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                current === c ? "bg-gray-800" : "hover:bg-gray-800/60"
              }`}
            >
              <FlagIcon className={`w-4 h-4 flex-shrink-0 ${FLAG_TEXT[c]}`} filled />
              <span className={`text-sm flex-1 min-w-0 truncate ${legend[c] ? "text-gray-200" : "text-gray-500 capitalize"}`}>
                {legend[c] || c}
              </span>
              {current === c && <span className="text-xs text-gray-400">✓</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between px-4 py-3 border-t border-gray-800">
          {current ? (
            <button onClick={() => onPick(null)} className="text-xs text-red-400 hover:text-red-300">
              Remove flag
            </button>
          ) : <span />}
          <button onClick={onClose} className="text-xs text-gray-400 hover:text-gray-200">Cancel</button>
        </div>
      </div>
    </>
  );
}

function FlagLegendModal({ legend, onSaved, onClose }: {
  legend: Record<string, string>;
  onSaved: (legend: Record<string, string>) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({ ...legend });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      onSaved(await saveFlagLegend(draft));
      onClose();
    } catch {
      setError("Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/70" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 max-w-sm mx-auto bg-[#111] border border-gray-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-800">
          <p className="text-sm font-semibold text-white">Flag meanings</p>
          <p className="text-xs text-gray-500 mt-0.5">Internal to admins only — not shown to users.</p>
        </div>
        <div className="p-4 space-y-2 max-h-[60vh] overflow-y-auto">
          {FLAG_COLORS.map((c) => (
            <div key={c} className="flex items-center gap-3">
              <FlagIcon className={`w-4 h-4 flex-shrink-0 ${FLAG_TEXT[c]}`} filled />
              <input
                value={draft[c] ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [c]: e.target.value }))}
                placeholder={`Meaning of ${c}…`}
                maxLength={200}
                className="flex-1 min-w-0 bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-orange-500/50"
              />
            </div>
          ))}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 px-4 py-3 border-t border-gray-800">
          <button onClick={onClose} className="text-xs text-gray-400 hover:text-gray-200">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-sm font-medium transition-colors"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </>
  );
}
