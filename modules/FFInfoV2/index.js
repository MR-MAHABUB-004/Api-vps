const axios = require("axios");

const BASE = "https://gameskinbo.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const TIMEOUT = 15000;
const API_OWNER = "MAHABUB RAHMAN";

// ---------- helpers ----------

function getCookieFromResponse(res, name = "csrf_token") {
  const setCookie = res.headers["set-cookie"] || [];
  for (const c of setCookie) {
    const match = c.match(new RegExp(`${name}=([^;]+)`));
    if (match) return match[1];
  }
  return null;
}

function findToken(data, keys) {
  if (!data) return null;
  if (typeof data === "string") return data;
  for (const k of keys) {
    if (data[k]) return data[k];
    if (data.data && data.data[k]) return data.data[k];
  }
  return null;
}

// Remove null, undefined, and empty-string values recursively
function cleanObject(obj) {
  if (Array.isArray(obj)) {
    return obj.map(cleanObject).filter(v => v !== null && v !== undefined);
  }
  if (obj && typeof obj === "object") {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      const cleaned = cleanObject(value);
      if (cleaned !== null && cleaned !== undefined && cleaned !== "") {
        result[key] = cleaned;
      }
    }
    return result;
  }
  return obj;
}

// Parse a JSON string field, returning null on failure
function parseJsonField(value) {
  if (value == null) return null;
  if (Array.isArray(value) || typeof value === "object") return value;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return null;
}

// ---------- API steps ----------

async function getCsrf(existingCookie) {
  const res = await axios.get(`${BASE}/api/csrf-token`, {
    timeout: TIMEOUT,
    headers: {
      "User-Agent": UA,
      Accept: "application/json",
      ...(existingCookie ? { Cookie: `csrf_token=${existingCookie}` } : {})
    }
  });

  const cookie = getCookieFromResponse(res) || existingCookie;
  const token = findToken(res.data, ["csrfToken", "csrf_token", "token", "csrf"]);

  if (!token) throw new Error("CSRF token not found");
  return { token, cookie };
}

async function createSession(uid, csrf) {
  const res = await axios.post(
    `${BASE}/api/ff_id_checker/session`,
    { uid },
    {
      timeout: TIMEOUT,
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: BASE,
        Referer: `${BASE}/free_fire_id_checker`,
        "X-API-Client": "gameskinbo-web",
        "X-CSRF-Token": csrf.token,
        Cookie: `csrf_token=${csrf.cookie}`
      }
    }
  );

  const sessionToken = findToken(res.data, [
    "token",
    "sessionToken",
    "session_token",
    "checkerToken",
    "ff_id_checker_token"
  ]);

  if (!sessionToken) throw new Error("Session token not found");
  return sessionToken;
}

async function checkId(uid, sessionToken, csrf) {
  const res = await axios.post(
    `${BASE}/api/ff_id_checker`,
    { uid },
    {
      timeout: TIMEOUT,
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: BASE,
        Referer: `${BASE}/api/ff_id_checker`,
        "X-API-Client": "gameskinbo-web",
        "X-CSRF-Token": csrf.token,
        "X-FF-ID-Checker-Token": sessionToken,
        Cookie: `csrf_token=${csrf.cookie}`
      }
    }
  );
  return res.data;
}

async function lookupUid(uid) {
  const csrf1 = await getCsrf();
  const sessionToken = await createSession(uid, csrf1);
  const csrf2 = await getCsrf();
  return checkId(uid, sessionToken, csrf2);
}

// ---------- response shaping ----------

function shapeData(raw) {
  if (!raw || typeof raw !== "object") return {};

  const data = raw.data || raw;

  const account = {
    uid: data.uid,
    name: data.name,
    level: data.level,
    exp: data.exp,
    region: data.region,
    likes: data.likes != null ? Number(data.likes) : undefined,
    prime_level: data.prime_level,
    account_type: data.account_type,
    season_id: data.season_id,
    release_version: data.release_version,
    credit_score: data.credit_score,
    created_at: data.created_at,
    last_login: data.last_login,
    days_old: data.days_old
  };

  const rank = {
    br_rank_point: data.br_rank_point,
    br_max_rank: data.br_max_rank,
    cs_rank_point: data.cs_rank_point,
    cs_max_rank: data.cs_max_rank,
    cs_rank: data.cs_rank,
    show_br_rank: data.show_br_rank,
    show_cs_rank: data.show_cs_rank,
    rank_show: data.rank_show
  };

  const profile = {
    title: data.title,
    signature: data.signature,
    gender: data.gender,
    language: data.language,
    time_active: data.time_active,
    avatar_id: data.equipped_avatar_id,
    banner_id: data.equipped_banner_id,
    pin_id: data.pin_id,
    badge_id: data.badge_id,
    banner_image: data.banner_image
  };

  const equipped = {
    bp_id: data.equipped_bp_id,
    bp_badges: data.equipped_bp_badges,
    skills: parseJsonField(data.equipped_skills),
    outfit: parseJsonField(data.equipped_outfit),
    weapon: parseJsonField(data.equipped_weapon),
    head_id: data.head_id,
    face_paint_id: data.face_paint_id,
    mask_id: data.mask_id,
    top_id: data.top_id,
    bottom_id: data.bottom_id,
    shoe_id: data.shoe_id
  };

  const pet = {
    id: data.pet_id,
    name: data.pet_name,
    level: data.pet_level,
    exp: data.pet_exp,
    type: data.pet_type,
    skin_id: data.pet_skin_id,
    is_selected: data.pet_is_selected,
    selected_skill_id: data.pet_selected_skill_id,
    equipped: data.pet_equipped
  };

  const guild = {
    id: data.guild_id,
    name: data.guild_name,
    level: data.guild_level,
    members: data.guild_member,
    capacity: data.guild_capacity,
    leader: {
      uid: data.guild_leader_uid,
      name: data.guild_leader_name,
      level: data.guild_leader_level,
      exp: data.guild_leader_exp,
      region: data.guild_leader_region,
      likes: data.guild_leader_likes,
      br_rank: data.guild_leader_br_rank,
      br_max_rank: data.guild_leader_br_max_rank,
      br_points: data.guild_leader_br_points,
      cs_rank: data.guild_leader_cs_rank,
      cs_max_rank: data.guild_leader_cs_max_rank,
      cs_points: data.guild_leader_cs_points,
      badge_id: data.guild_leader_badge_id,
      pin_id: data.guild_leader_pin_id,
      banner_id: data.guild_leader_banner_id,
      avatar_id: data.guild_leader_avatar_id,
      season_id: data.guild_leader_season_id,
      release_version: data.guild_leader_release_version,
      has_elite_pass: data.guild_leader_has_elite_pass,
      weapon_skins: parseJsonField(data.guild_leader_weapon_skins),
      created_at: data.guild_leader_created_at,
      last_login: data.guild_leader_last_login,
      title: data.guild_leader_title
    }
  };

  return cleanObject({ account, rank, profile, equipped, pet, guild });
}

// ---------- module ----------
// Same URL as before: GET /api/ffinfov2?uid=...

module.exports = {
  route: "api/ffinfov2",
  description: "Look up a Free Fire account by UID.",
  endpoints: [
    {
      method: "GET",
      path: "/",
      description: "Free Fire account info (account, rank, profile, equipped, pet, guild).",
      params: [
        { name: "uid", required: true, description: "Free Fire UID (5-15 digits)", example: "6605263063" }
      ],
      handler: async (req, res) => {
        const uid = String(req.query.uid || "").trim();
        if (!/^\d{5,15}$/.test(uid)) {
          return res.status(400).json({
            success: false,
            error: "Provide a valid numeric uid",
            api_owner: API_OWNER
          });
        }
        try {
          const raw = await lookupUid(uid);
          res.json({ success: true, uid, api_owner: API_OWNER, data: shapeData(raw) });
        } catch (err) {
          console.error("ffinfo error:", err.message);
          res.status(err.response?.status || 500).json({
            success: false,
            uid,
            api_owner: API_OWNER,
            error: err.message,
            upstream: err.response?.data
          });
        }
      }
    }
  ],

  lookupUid
};
