const DEFAULT_REDIRECT_URI = "https://grandrp-bulest.vercel.app/";

export default async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "POST" && req.method !== "GET") {
        return res.status(405).json({ error: "Method Not Allowed. Chỉ hỗ trợ GET hoặc POST." });
    }

    try {
        let parsedBody = {};
        if (req.method === "POST") {
            if (typeof req.body === "string") {
                try {
                    parsedBody = JSON.parse(req.body);
                } catch (_) {
                    parsedBody = {};
                }
            } else if (req.body && typeof req.body === "object") {
                parsedBody = req.body;
            }
        }

        const code = req.method === "POST" ? parsedBody.code : req.query?.code;
        const redirectUri =
            (req.method === "POST" ? parsedBody.redirect_uri : req.query?.redirect_uri) ||
            process.env.DISCORD_REDIRECT_URI ||
            DEFAULT_REDIRECT_URI;

        if (!code) {
            return res.status(400).json({ error: "Thiếu mã xác thực (code) từ Discord." });
        }

        const clientId = (process.env.DISCORD_CLIENT_ID || "").trim();
        const clientSecret = (process.env.DISCORD_CLIENT_SECRET || "").trim();

        if (!clientId || !clientSecret) {
            return res.status(500).json({
                error: "Thiếu biến môi trường DISCORD_CLIENT_ID hoặc DISCORD_CLIENT_SECRET trên máy chủ.",
            });
        }

        const params = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: "authorization_code",
            code: String(code),
            redirect_uri: String(redirectUri),
        });

        const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params.toString(),
        });

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok || !tokenData.access_token) {
            return res.status(401).json({
                error: tokenData.error_description || tokenData.error || "invalid_client",
                discord_error: tokenData.error || "token_exchange_failed",
                details: tokenData,
            });
        }

        const userResponse = await fetch("https://discord.com/api/users/@me", {
            headers: {
                Authorization: `Bearer ${tokenData.access_token}`,
            },
        });

        const discordUser = await userResponse.json();

        if (!userResponse.ok || !discordUser || !discordUser.id) {
            return res.status(401).json({
                error: "Không thể lấy thông tin tài khoản từ Discord API (/users/@me).",
            });
        }

        const formattedUsername =
            discordUser.global_name ||
            (discordUser.discriminator && discordUser.discriminator !== "0"
                ? `${discordUser.username}#${discordUser.discriminator}`
                : discordUser.username);

        const avatarUrl = discordUser.avatar
            ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png?size=128`
            : null;

        return res.status(200).json({
            user: {
                id: String(discordUser.id),
                username: formattedUsername,
                avatar: avatarUrl,
            },
        });
    } catch (error) {
        return res.status(500).json({
            error: error?.message || "Lỗi hệ thống khi xác thực Discord OAuth2.",
        });
    }
}
