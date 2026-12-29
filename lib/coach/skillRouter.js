// Keyword router and cached loader for coaching skill modules.

const fs = require("node:fs");
const path = require("node:path");

const SKILLS_DIR = path.join(__dirname, "skills");
const MAX_ACTIVE_SKILLS = 3;

// Null-prototype allowlist of valid skill IDs -> filenames
const SKILL_FILES = Object.freeze(
  Object.assign(Object.create(null), {
    "training-load": "training-load.md",
    "recovery-analysis": "recovery-analysis.md",
    "performance-analysis": "performance-analysis.md",
    "training-planner": "training-planner.md",
    "race-strategy": "race-strategy.md",
    "multisport-analysis": "multisport-analysis.md",
    "garmin-data": "garmin-data.md",
    "coach-review": "coach-review.md",
  })
);

const skillCache = new Map();

function loadSkillMarkdown(skillId) {
  if (typeof skillId !== "string" || !Object.hasOwn(SKILL_FILES, skillId)) return "";
  const filename = SKILL_FILES[skillId];
  if (skillCache.has(skillId)) return skillCache.get(skillId);
  const fullPath = path.join(SKILLS_DIR, filename);
  const content = fs.readFileSync(fullPath, "utf8").trim();
  skillCache.set(skillId, content);
  return content;
}

const INTENT_RULES = [
  {
    id: "coach-review",
    weight: 5,
    pattern:
      /\b(correct|wrong|mistake|contradict|error|hallucinat|doesn['’]?t show|not on (the |my )?calendar|why did you|audit|double[- ]check|sanity check|stray date|removed .* added|are you sure)\b/i,
  },
  {
    id: "recovery-analysis",
    weight: 4,
    pattern:
      /\b(hrv|sleep|nap|rest(ing)?\s*(hr|heart)|body battery|stress|recover(y|ing)?|fatigu(e|ed)|tired|sore|heavy legs|overtrain(ing|ed)?|burnt? ?out|sick|ill|should i (train|run|ride|work ?out) today|ready|readiness)\b/i,
  },
  {
    id: "training-load",
    weight: 4,
    pattern:
      /\b(atl|ctl|tsb|acwr|load|overload|overtrain(ing|ed)?|unproductive|productive|maintaining|strained|overreaching|detraining|ramp|volume|intensity distribution|anaerobic shortage|zone split|fatigue)\b/i,
  },
  {
    id: "training-planner",
    weight: 4,
    pattern:
      /\b(plan|schedule|workout|session|adjust|swap|move|reschedule|shift|replace|cancel|take .* off|rest day|today['’]?s|tomorrow|this week|next week|build me|calendar|should i (train|run|ride|keep))\b/i,
  },
  {
    id: "race-strategy",
    weight: 4,
    pattern:
      /\b(race|marathon|half[- ]?marathon|10k|5k|sun run|bmo|taper|peak|base phase|build phase|countdown|roadmap|pacing|goal pace|sub[- ]?2|tune[- ]?up|race day)\b/i,
  },
  {
    id: "performance-analysis",
    weight: 4,
    pattern:
      /\b(fitter|fitness|vo2|vo₂|vdot|predict(ion|ed)?|pace|speed|power|watts?|threshold|lthr|efficiency|decoupling|drift|splits?|laps?|cadence|intervals?|last (run|ride)|improv(e|ing|ement)|progress(ion)?|trend|compare|last \d+ weeks?|debrief|analyze|how was my)\b/i,
  },
  {
    id: "multisport-analysis",
    weight: 4,
    pattern:
      /\b(cycl(ing|e)|bike|biking|trainer|spin|ride|riding|hybrid|cross[- ]?train|multisport|run.*bike|bike.*run|low[- ]?impact|sport split|strength|gym|lift(ing)?|swim(ming)?)\b/i,
  },
  {
    id: "garmin-data",
    weight: 3,
    pattern:
      /\b(garmin|sync(ed|ing)?|stale|missing data|how (is|are) .* calculated|formula|source|provenance|watch status|baseline|archive|compare .* weeks?|history)\b/i,
  },
];

function scoreText(text, scores, multiplier = 1) {
  const s = String(text || "");
  if (!s) return;
  for (const rule of INTENT_RULES) {
    const matches = s.match(new RegExp(rule.pattern.source, "gi"));
    if (matches && matches.length > 0) {
      // Cap match boost per rule so one repeated word can't drown out other relevant intents
      const bonus = Math.min(2, matches.length - 1);
      scores.set(rule.id, (scores.get(rule.id) || 0) + (rule.weight + bonus) * multiplier);
    }
  }
}

function routeChatSkills(userMessage, recentMessages = []) {
  const scores = new Map();
  scoreText(userMessage, scores, 1.0);

  // Give light weight to the immediately preceding user turn for short follow-ups ("what about Monday?")
  const prevUser = [...(recentMessages || [])]
    .reverse()
    .find((m) => m?.role === "user" && String(m.content || "").trim() !== String(userMessage || "").trim());
  if (prevUser && String(userMessage || "").trim().length < 90) {
    scoreText(prevUser.content, scores, 0.45);
  }

  // Pair companion skills for well-known composite questions
  const msg = String(userMessage || "");
  if (/\b(should i (train|run|ride|work ?out)|today['’]?s workout|adjust my plan)\b/i.test(msg)) {
    scores.set("recovery-analysis", (scores.get("recovery-analysis") || 0) + 3);
    scores.set("training-load", (scores.get("training-load") || 0) + 3);
    scores.set("training-planner", (scores.get("training-planner") || 0) + 3);
  }
  if (/\b(overtrain|fatigue|burnt? ?out)\b/i.test(msg)) {
    scores.set("training-load", (scores.get("training-load") || 0) + 3);
    scores.set("recovery-analysis", (scores.get("recovery-analysis") || 0) + 3);
  }
  if (/\b(cycling|bike|ride|spin).*(run|running)|(run|running).*(cycling|bike|ride|spin)\b/i.test(msg)) {
    scores.set("multisport-analysis", (scores.get("multisport-analysis") || 0) + 4);
    scores.set("training-load", (scores.get("training-load") || 0) + 2);
  }
  if (/\b(fitter|fitness|improving|progress(ion)?)\b/i.test(msg)) {
    scores.set("performance-analysis", (scores.get("performance-analysis") || 0) + 3);
    scores.set("training-load", (scores.get("training-load") || 0) + 2);
  }
  if (/\bprepare\b.*\b(race|marathon|half|10k|5k)\b/i.test(msg)) {
    scores.set("race-strategy", (scores.get("race-strategy") || 0) + 4);
    scores.set("training-planner", (scores.get("training-planner") || 0) + 3);
  }
  if (/\bcompare\b.*\b\d+\s*(week|month|day)/i.test(msg)) {
    scores.set("performance-analysis", (scores.get("performance-analysis") || 0) + 4);
    scores.set("garmin-data", (scores.get("garmin-data") || 0) + 3);
  }

  let selected = Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_ACTIVE_SKILLS)
    .map(([id]) => id);

  if (selected.length === 0) {
    selected = ["training-load", "recovery-analysis", "training-planner"];
  }

  return buildSkillBundle(selected);
}

function routeSyncSkills(trigger) {
  let selected;
  if (trigger === "new_activity") {
    selected = ["training-load", "multisport-analysis", "training-planner"];
  } else if (trigger === "recovery_red_flag") {
    selected = ["recovery-analysis", "training-load", "training-planner"];
  } else if (trigger === "morning_recovery") {
    selected = ["recovery-analysis", "training-planner"];
  } else {
    selected = ["training-load", "recovery-analysis", "training-planner"];
  }
  return buildSkillBundle(selected);
}

function buildSkillBundle(skillIds) {
  const uniqueValid = [...new Set(skillIds)]
    .filter((id) => typeof id === "string" && Object.hasOwn(SKILL_FILES, id))
    .slice(0, MAX_ACTIVE_SKILLS);
  const blocks = uniqueValid.map((id) => loadSkillMarkdown(id)).filter(Boolean);
  return {
    skillIds: uniqueValid,
    sectionsText: blocks.join("\n\n"),
  };
}

module.exports = {
  routeChatSkills,
  routeSyncSkills,
};
