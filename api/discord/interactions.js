import nacl from "tweetnacl";

export const config = {
    api: {
        bodyParser: false,
    },
};

function getRawBody(req) {
    return new Promise((resolve, reject) => {
        if (typeof req.rawBody === "string") return resolve(Buffer.from(req.rawBody));
        if (Buffer.isBuffer(req.body)) return resolve(req.body);
        if (typeof req.body === "string") return resolve(Buffer.from(req.body));
        if (req.readableEnded) {
            return resolve(Buffer.from(req.body ? JSON.stringify(req.body) : ""));
        }

        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

function verifyDiscordSignature(rawBodyBuf, signatureHex, timestamp, publicKeyHex) {
    if (!signatureHex || !timestamp || !publicKeyHex) return false;
    try {
        const sig = Buffer.from(signatureHex, "hex");
        const pub = Buffer.from(publicKeyHex, "hex");
        const msg = Buffer.concat([Buffer.from(timestamp), rawBodyBuf]);
        return nacl.sign.detached.verify(msg, sig, pub);
    } catch (_) {
        return false;
    }
}

export default async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).send("Method Not Allowed");

    const rawBody = await getRawBody(req);
    const sig = req.headers["x-signature-ed25519"];
    const ts = req.headers["x-signature-timestamp"];
    const publicKey = process.env.DISCORD_PUBLIC_KEY;

    if (!verifyDiscordSignature(rawBody, sig, ts, publicKey)) {
        return res.status(401).send("Invalid request signature");
    }

    const interaction = JSON.parse(rawBody.toString("utf8"));

    if (interaction.type === 1) {
        return res.status(200).json({ type: 1 });
    }

    if (interaction.type === 3) {
        const reviewer = interaction.member?.user || interaction.user;
        const reviewerRoles = interaction.member?.roles || [];
        const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;

        if (staffRoleId && !reviewerRoles.includes(staffRoleId)) {
            return res.status(200).json({
                type: 4,
                data: { content: "❌ Bạn không có quyền duyệt đơn Whitelist.", flags: 64 },
            });
        }

        const [action, appId] = String(interaction.data?.custom_id || "").split(":");
        const nextStatus = action === "wl_approve" ? "approved" : action === "wl_reject" ? "rejected" : null;

        if (!nextStatus || !appId) {
            return res.status(200).json({
                type: 4,
                data: { content: "⚠️ Action không hợp lệ.", flags: 64 },
            });
        }

        const supabaseUrl = process.env.SUPABASE_URL;
        const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        const sbHeaders = {
            "Content-Type": "application/json",
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            Prefer: "return=representation",
        };

        const patchRes = await fetch(
            `${supabaseUrl}/rest/v1/whitelist_applications?id=eq.${encodeURIComponent(appId)}`,
            {
                method: "PATCH",
                headers: sbHeaders,
                body: JSON.stringify({
                    status: nextStatus,
                    reviewed_by: reviewer?.username || reviewer?.id || "Staff",
                    reviewed_at: new Date().toISOString(),
                }),
            }
        );

        const updatedRows = await patchRes.json();
        const appData = Array.isArray(updatedRows) ? updatedRows[0] : null;

        if (
            nextStatus === "approved" &&
            appData?.discord_id &&
            process.env.DISCORD_BOT_TOKEN &&
            process.env.DISCORD_GUILD_ID &&
            process.env.DISCORD_WHITELIST_ROLE_ID
        ) {
            await fetch(
                `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}/members/${appData.discord_id}/roles/${process.env.DISCORD_WHITELIST_ROLE_ID}`,
                {
                    method: "PUT",
                    headers: {
                        Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
                        "X-Audit-Log-Reason": `Approved whitelist ${appData.code}`,
                    },
                }
            );
        }

        const oldEmbed = interaction.message?.embeds?.[0] || {};
        const statusText = nextStatus === "approved"
            ? `✅ ĐÃ DUYỆT bởi <@${reviewer?.id}>`
            : `❌ ĐÃ TỪ CHỐI bởi <@${reviewer?.id}>`;

        const updatedFields = (oldEmbed.fields || []).map((f) =>
            f.name === "Trạng thái" ? { ...f, value: statusText } : f
        );

        return res.status(200).json({
            type: 7,
            data: {
                embeds: [
                    {
                        ...oldEmbed,
                        color: nextStatus === "approved" ? 0x10b981 : 0xef4444,
                        fields: updatedFields,
                    },
                ],
                components: [],
            },
        });
    }

    return res.status(200).json({ type: 1 });
}
