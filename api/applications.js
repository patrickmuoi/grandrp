export default async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") return res.status(200).end();

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const botToken = process.env.DISCORD_BOT_TOKEN;
    const reviewChannelId = process.env.DISCORD_REVIEW_CHANNEL_ID;

    if (!supabaseUrl || !supabaseKey) {
        return res.status(500).json({ error: "Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY." });
    }

    const sbHeaders = {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
    };

    if (req.method === "GET") {
        const discordId = String(req.query?.discord_id || "").trim();
        if (!discordId) {
            return res.status(400).json({ error: "Thiếu discord_id." });
        }

        const url = `${supabaseUrl}/rest/v1/whitelist_applications?discord_id=eq.${encodeURIComponent(discordId)}&order=created_at.desc&limit=1`;
        const r = await fetch(url, { headers: sbHeaders });
        const rows = await r.json();

        if (!r.ok) {
            return res.status(500).json({ error: "Lỗi truy vấn database.", details: rows });
        }

        return res.status(200).json({ application: rows[0] || null });
    }

    if (req.method === "POST") {
        const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});

        if (!body.discord_id || !body.discord_username || !body.real_gender || !body.char_name || !body.char_gender || !body.steam_url || !body.backstory_text) {
            return res.status(400).json({ error: "Thiếu thông tin bắt buộc trong đơn đăng ký." });
        }

        const checkUrl = `${supabaseUrl}/rest/v1/whitelist_applications?discord_id=eq.${encodeURIComponent(String(body.discord_id))}&status=eq.approved&select=id,code&limit=1`;
        const checkRes = await fetch(checkUrl, { headers: sbHeaders });
        if (checkRes.ok) {
            const approvedRows = await checkRes.json();
            if (Array.isArray(approvedRows) && approvedRows.length > 0) {
                return res.status(409).json({
                    error: "Tài khoản Discord của bạn đã được duyệt Whitelist, không thể tạo đơn mới.",
                    code: "ALREADY_WHITELISTED",
                    existing_code: approvedRows[0].code,
                });
            }
        }

        const payload = {
            code: body.code,
            discord_id: String(body.discord_id),
            discord_username: String(body.discord_username),
            real_name: body.real_name || null,
            real_gender: String(body.real_gender),
            birth_year: Number(body.birth_year),
            steam_url: String(body.steam_url),
            char_name: String(body.char_name),
            char_gender: body.char_gender ? String(body.char_gender) : null,
            char_dob: String(body.char_dob),
            char_origin: String(body.char_origin),
            rp_exp: String(body.rp_exp),
            backstory_text: String(body.backstory_text),
            q1: String(body.q1),
            q2: String(body.q2),
            q3_answer: String(body.q3_answer),
            status: "pending",
        };

        const insertRes = await fetch(`${supabaseUrl}/rest/v1/whitelist_applications`, {
            method: "POST",
            headers: { ...sbHeaders, Prefer: "return=representation" },
            body: JSON.stringify(payload),
        });

        const inserted = await insertRes.json();
        if (!insertRes.ok || !Array.isArray(inserted) || !inserted[0]) {
            return res.status(500).json({ error: "Không thể lưu đơn vào database.", details: inserted });
        }

        const appRecord = inserted[0];

        if (botToken && reviewChannelId) {
            try {
                const snippet = appRecord.backstory_text.length > 600
                    ? `${appRecord.backstory_text.slice(0, 600)}...`
                    : appRecord.backstory_text;

                await fetch(`https://discord.com/api/v10/channels/${reviewChannelId}/messages`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bot ${botToken}`,
                    },
                    body: JSON.stringify({
                        embeds: [
                            {
                                title: `ĐƠN WHITELIST MỚI • ${appRecord.code}`,
                                color: 0xf59e0b,
                                fields: [
                                    { name: "Người nộp", value: `<@${appRecord.discord_id}> (${appRecord.discord_username})`, inline: true },
                                    { name: "Discord ID", value: `\`${appRecord.discord_id}\``, inline: true },
                                    { name: "Giới tính thật", value: appRecord.real_gender || "Chưa khai báo", inline: true },
                                    { name: "Năm sinh", value: `${appRecord.birth_year}`, inline: true },
                                    { name: "Nhân vật IC", value: appRecord.char_name, inline: true },
                                    { name: "Giới tính", value: appRecord.char_gender || "Chưa khai báo", inline: true },
                                    { name: "Quốc tịch", value: appRecord.char_origin, inline: true },
                                    { name: "Kinh nghiệm RP", value: appRecord.rp_exp, inline: true },
                                    { name: "Steam", value: appRecord.steam_url, inline: false },
                                    { name: "Tiểu sử nhân vật", value: snippet || "Không có", inline: false },
                                    { name: "Câu 3 (RDM)", value: `Đáp án ${appRecord.q3_answer}`, inline: true },
                                    { name: "Trạng thái", value: "⏳ Đang chờ xét duyệt", inline: true },
                                ],
                                timestamp: new Date().toISOString(),
                            },
                        ],
                        components: [
                            {
                                type: 1,
                                components: [
                                    {
                                        type: 2,
                                        style: 3,
                                        label: "Duyệt đơn",
                                        custom_id: `wl_approve:${appRecord.id}`,
                                    },
                                    {
                                        type: 2,
                                        style: 4,
                                        label: "Từ chối",
                                        custom_id: `wl_reject:${appRecord.id}`,
                                    },
                                ],
                            },
                        ],
                    }),
                });
            } catch (discordErr) {
                console.error("Discord notify error:", discordErr);
            }
        }

        return res.status(201).json({ application: appRecord });
    }

    return res.status(405).json({ error: "Method Not Allowed" });
}
