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

function buildDmEmbed(appData, nextStatus, reviewer, reason = "") {
    const isApproved = nextStatus === "approved";
    const reviewerLabel = reviewer?.global_name || reviewer?.username || (reviewer?.id ? `<@${reviewer.id}>` : "Ban Quản Trị");

    const fields = [
        { name: "Nhân vật IC", value: appData.char_name || "Không rõ", inline: true },
        { name: "Trạng thái", value: isApproved ? "✅ Đã duyệt" : "❌ Bị từ chối", inline: true },
        { name: isApproved ? "Người duyệt" : "Người xử lý", value: String(reviewerLabel), inline: true },
    ];

    if (!isApproved && reason) {
        fields.push({ name: "Lý do từ chối", value: reason, inline: false });
    }

    return {
        title: isApproved
            ? `✅ ĐƠN WHITELIST ĐÃ ĐƯỢC DUYỆT • ${appData.code || ""}`
            : `❌ ĐƠN WHITELIST BỊ TỪ CHỐI • ${appData.code || ""}`,
        description: isApproved
            ? "Đơn Whitelist của bạn đã được duyệt chúc bạn có niềm vui khi trải nghiệm Grand Roleplay!"
            : `Rất tiếc <@${appData.discord_id}>, đơn Whitelist của bạn tại **Grand Roleplay** đã bị từ chối.`,
        color: isApproved ? 0x10b981 : 0xef4444,
        fields,
        footer: {
            text: isApproved
                ? "Grand Roleplay • Chào mừng bạn gia nhập thành phố!"
                : "Grand Roleplay • Vui lòng liên hệ Staff trên Discord nếu cần hỗ trợ.",
        },
        timestamp: new Date().toISOString(),
    };
}

async function sendWhitelistResultDM(botToken, appData, nextStatus, reviewer, reason = "") {
    try {
        const dmChannelRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bot ${botToken}`,
            },
            body: JSON.stringify({ recipient_id: String(appData.discord_id) }),
        });

        const dmChannel = await dmChannelRes.json();
        if (!dmChannelRes.ok || !dmChannel?.id) {
            console.error("Failed to open DM channel:", dmChannel);
            return;
        }

        const msgRes = await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bot ${botToken}`,
            },
            body: JSON.stringify({
                embeds: [buildDmEmbed(appData, nextStatus, reviewer, reason)],
            }),
        });

        if (!msgRes.ok) {
            const errData = await msgRes.json().catch(() => ({}));
            console.error("Failed to send DM message:", errData);
        }
    } catch (err) {
        console.error("Discord DM error:", err);
    }
}

async function processApplicationDecision({ appId, nextStatus, reason = "", reviewer, interaction, res }) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const sbHeaders = {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: "return=representation",
    };

    const patchBody = {
        status: nextStatus,
        reviewed_by: reviewer?.username || reviewer?.id || "Staff",
        reviewed_at: new Date().toISOString(),
    };
    if (nextStatus === "rejected" && reason) {
        patchBody.review_note = reason;
    }

    const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/whitelist_applications?id=eq.${encodeURIComponent(appId)}`,
        {
            method: "PATCH",
            headers: sbHeaders,
            body: JSON.stringify(patchBody),
        }
    );

    const updatedRows = await patchRes.json();
    const appData = Array.isArray(updatedRows) ? updatedRows[0] : null;

    const botToken = process.env.DISCORD_BOT_TOKEN;
    const sideEffects = [];

    if (nextStatus === "approved" && appData?.discord_id && botToken && process.env.DISCORD_GUILD_ID) {
        const roleIds = [];
        const memberRolesUrl = `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}/members/${appData.discord_id}/roles`;
        const auditLogReason = `Approved whitelist ${appData.code}`;
        const discordHeaders = {
            Authorization: `Bot ${botToken}`,
            "X-Audit-Log-Reason": auditLogReason,
        };

        if (process.env.DISCORD_WHITELIST_ROLE_ID) {
            roleIds.push(process.env.DISCORD_WHITELIST_ROLE_ID);
        }

        if (
            String(appData.real_gender || "").trim().toLowerCase() === "nữ" &&
            process.env.DISCORD_FEMALE_ROLE_ID
        ) {
            roleIds.push(process.env.DISCORD_FEMALE_ROLE_ID);
        }

        for (const roleId of roleIds) {
            sideEffects.push(
                fetch(`${memberRolesUrl}/${roleId}`, {
                    method: "PUT",
                    headers: discordHeaders,
                }).then(async (response) => {
                    if (!response.ok) {
                        console.error(`Discord role assign failed (${roleId}):`, await response.text());
                    }
                }).catch((err) => console.error(`Discord role assign error (${roleId}):`, err))
            );
        }

        const nonWhitelistRoleId = process.env.DISCORD_NON_WHITELIST_ROLE_ID;
        if (nonWhitelistRoleId) {
            sideEffects.push(
                fetch(`${memberRolesUrl}/${nonWhitelistRoleId}`, {
                    method: "DELETE",
                    headers: discordHeaders,
                }).then(async (response) => {
                    if (!response.ok) {
                        console.error(
                            `Discord Non Whitelist role removal failed (${nonWhitelistRoleId}):`,
                            await response.text()
                        );
                    }
                }).catch((err) => console.error("Discord Non Whitelist role removal error:", err))
            );
        }
    }

    if (appData?.discord_id && botToken) {
        sideEffects.push(sendWhitelistResultDM(botToken, appData, nextStatus, reviewer, reason));
    }

    if (sideEffects.length > 0) {
        await Promise.allSettled(sideEffects);
    }

    const oldEmbed = interaction.message?.embeds?.[0] || {};
    const statusText = nextStatus === "approved"
        ? `✅ ĐÃ DUYỆT bởi <@${reviewer?.id}>`
        : `❌ ĐÃ TỪ CHỐI bởi <@${reviewer?.id}>`;

    const updatedFields = (oldEmbed.fields || []).map((f) =>
        f.name === "Trạng thái" ? { ...f, value: statusText } : f
    );
    if (nextStatus === "rejected" && reason) {
        updatedFields.push({ name: "Lý do từ chối", value: reason, inline: false });
    }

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

    if (interaction.type === 3 || interaction.type === 5) {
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

        if (interaction.type === 3 && action === "wl_reject" && appId) {
            return res.status(200).json({
                type: 9,
                data: {
                    custom_id: `wl_reject_modal:${appId}`,
                    title: "Từ chối đơn Whitelist",
                    components: [
                        {
                            type: 1,
                            components: [
                                {
                                    type: 4,
                                    custom_id: "reject_reason",
                                    label: "Lý do từ chối đơn",
                                    style: 2,
                                    min_length: 3,
                                    max_length: 500,
                                    placeholder: "Nhập lý do từ chối để gửi tới người nộp đơn...",
                                    required: true,
                                },
                            ],
                        },
                    ],
                },
            });
        }

        if (interaction.type === 3 && action === "wl_approve" && appId) {
            return processApplicationDecision({
                appId,
                nextStatus: "approved",
                reviewer,
                interaction,
                res,
            });
        }

        if (interaction.type === 5 && action === "wl_reject_modal" && appId) {
            const reason = String(
                interaction.data?.components?.[0]?.components?.[0]?.value || ""
            ).trim() || "Không đạt yêu cầu";

            return processApplicationDecision({
                appId,
                nextStatus: "rejected",
                reason,
                reviewer,
                interaction,
                res,
            });
        }

        return res.status(200).json({
            type: 4,
            data: { content: "⚠️ Action không hợp lệ.", flags: 64 },
        });
    }

    return res.status(200).json({ type: 1 });
}
