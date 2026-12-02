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

        if (!body.discord_id || !body.discord_username || !body.real_gender || !body.char_name || !body.char_gender || !body.backstory_text || !body.random_question || !body.random_answer) {
            return res.status(400).json({ error: "Thiếu thông tin bắt buộc trong đơn đăng ký." });
        }

        const latestUrl = `${supabaseUrl}/rest/v1/whitelist_applications?discord_id=eq.${encodeURIComponent(String(body.discord_id))}&order=created_at.desc&limit=1`;
        const latestRes = await fetch(latestUrl, { headers: sbHeaders });
        if (!latestRes.ok) {
            const latestError = await latestRes.json().catch(() => ({}));
            return res.status(500).json({ error: "Không thể kiểm tra trạng thái đơn đăng ký.", details: latestError });
        }
        const latestRows = await latestRes.json();
        const latestApplication = Array.isArray(latestRows) ? latestRows[0] : null;

        if (latestApplication?.status === "approved") {
            return res.status(409).json({
                error: "Tài khoản Discord của bạn đã được duyệt Whitelist, không thể tạo đơn mới.",
                code: "ALREADY_WHITELISTED",
                existing_code: latestApplication.code,
            });
        }

        if (latestApplication?.status === "pending") {
            return res.status(409).json({
                error: "Đơn đăng ký của bạn đang chờ xét duyệt.",
                code: "APPLICATION_PENDING",
                existing_code: latestApplication.code,
            });
        }

        if (latestApplication?.status === "rejected") {
            const rejectedAt = new Date(latestApplication.reviewed_at || latestApplication.created_at);
            const cooldownEnd = new Date(rejectedAt.getTime() + 30 * 60 * 1000);
            const now = new Date();

            if (!isNaN(rejectedAt.getTime()) && now < cooldownEnd) {
                return res.status(429).json({
                    error: "Đơn của bạn vừa bị từ chối. Vui lòng đợi hết thời gian cooldown.",
                    code: "APPLICATION_COOLDOWN",
                    retry_at: cooldownEnd.toISOString(),
                    remaining_seconds: Math.ceil((cooldownEnd.getTime() - now.getTime()) / 1000),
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
            steam_url: body.steam_url ? String(body.steam_url) : null,
            char_name: String(body.char_name),
            char_gender: body.char_gender ? String(body.char_gender) : null,
            char_dob: String(body.char_dob),
            char_origin: String(body.char_origin),
            rp_exp: String(body.rp_exp),
            backstory_text: String(body.backstory_text),
            q1: String(body.q1),
            q2: String(body.q2),
            q3_answer: String(body.q3_answer),
            random_question: body.random_question ? String(body.random_question) : null,
            random_answer: body.random_answer ? String(body.random_answer) : null,
            random_answer_text: body.random_answer_text ? String(body.random_answer_text) : null,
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
                const limitEmbedText = (text, limit = 1024) => {
                    const value = String(text || "Không có").trim();
                    return value.length > limit ? `${value.slice(0, limit - 3)}...` : value;
                };
                const q3Labels = {
                    A: "A. Cảnh sát nổ súng tiêu diệt đối tượng cướp ngân hàng sau khi đối tượng này bắn trả lực lượng chức năng.",
                    B: "B. Rút súng bắn gục một người chơi lạ mặt đang đứng chờ xe buýt mà không có bất kỳ lời nói, mâu thuẫn hay tình huống RP nào trước đó.",
                    C: "C. Hai băng đảng tuyên chiến và hẹn đấu súng tại khu vực hoang vắng ngoài thành phố sau khi đã thương lượng bất thành."
                };
                const q3Answer = appRecord.q3_answer
                    ? q3Labels[String(appRecord.q3_answer).toUpperCase()] || `Đáp án ${appRecord.q3_answer}`
                    : "Không có";
                const randomAnswer = appRecord.random_answer
                    ? appRecord.random_answer_text
                        ? `${appRecord.random_answer}. ${appRecord.random_answer_text}`
                        : `Đáp án ${appRecord.random_answer}`
                    : "Không có";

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
                                    { name: "Steam", value: appRecord.steam_url || "Không cung cấp", inline: false },
                                    { name: "Tiểu sử nhân vật", value: snippet || "Không có", inline: false },
                                    { name: "Câu 1 (MG & PG)", value: limitEmbedText(appRecord.q1), inline: false },
                                    { name: "Câu 2 (NVL)", value: limitEmbedText(appRecord.q2), inline: false },
                                    { name: "Câu 3 (RDM)", value: limitEmbedText(q3Answer), inline: false },
                                    { name: "Câu ngẫu nhiên", value: appRecord.random_question || "Không có", inline: false },
                                    { name: "Đáp án câu ngẫu nhiên", value: limitEmbedText(randomAnswer), inline: true },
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
