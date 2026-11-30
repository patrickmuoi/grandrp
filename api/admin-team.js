export default async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") return res.status(200).end();
    if (req.method !== "GET") return res.status(405).json({ error: "Method Not Allowed" });

    const botToken = process.env.DISCORD_BOT_TOKEN;
    const guildId = process.env.DISCORD_GUILD_ID;
    const adminTeamRoleId = process.env.DISCORD_ADMIN_TEAM_ROLE_ID;
    const founderTeamRoleId = process.env.DISCORD_FOUNDER_TEAM_ROLE_ID;

    if (!botToken || !guildId || (!adminTeamRoleId && !founderTeamRoleId)) {
        return res.status(500).json({
            error: "Thiếu DISCORD_BOT_TOKEN, DISCORD_GUILD_ID hoặc role ID Admin/Founder.",
        });
    }

    try {
        const headers = {
            Authorization: `Bot ${botToken}`,
        };

        const roleResponse = await fetch(
            `https://discord.com/api/v10/guilds/${guildId}/roles`,
            { headers }
        );
        const roles = await roleResponse.json();
        if (!roleResponse.ok) {
            return res.status(502).json({ error: "Không thể lấy danh sách role Discord.", details: roles });
        }

        const adminRole = Array.isArray(roles)
            ? roles.find((role) => role.id === adminTeamRoleId)
            : null;
        const founderRole = Array.isArray(roles)
            ? roles.find((role) => role.id === founderTeamRoleId)
            : null;

        const adminMembers = [];
        const founderMembers = [];
        let after = "";

        while (true) {
            const params = new URLSearchParams({ limit: "1000" });
            if (after) params.set("after", after);

            const memberResponse = await fetch(
                `https://discord.com/api/v10/guilds/${guildId}/members?${params}`,
                { headers }
            );
            const page = await memberResponse.json();
            if (!memberResponse.ok) {
                return res.status(502).json({ error: "Không thể lấy danh sách thành viên Discord.", details: page });
            }
            if (!Array.isArray(page) || page.length === 0) break;

            for (const member of page) {
                if (!Array.isArray(member.roles)) continue;
                const user = member.user || {};
                const displayName =
                    member.nick ||
                    user.global_name ||
                    user.display_name ||
                    user.username ||
                    "Thành viên";

                const avatarUrl = user.avatar
                    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
                    : `https://cdn.discordapp.com/embed/avatars/${Number(user.discriminator || 0) % 5}.png`;

                const memberData = {
                    id: String(user.id || ""),
                    name: displayName,
                    username: user.username || "",
                    avatar: member.avatar
                        ? `https://cdn.discordapp.com/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.png?size=128`
                        : avatarUrl,
                    banner: user.banner
                        ? `https://cdn.discordapp.com/banners/${user.id}/${user.banner}.${user.banner.startsWith("a_") ? "gif" : "png"}?size=512`
                        : "",
                };

                if (founderTeamRoleId && member.roles.includes(founderTeamRoleId)) {
                    founderMembers.push({ ...memberData, roleName: founderRole?.name || "Founder Team" });
                }
                if (adminTeamRoleId && member.roles.includes(adminTeamRoleId)) {
                    adminMembers.push({ ...memberData, roleName: adminRole?.name || "Admin Team" });
                }
            }

            if (page.length < 1000) break;
            after = page[page.length - 1].user?.id || "";
            if (!after) break;
        }

        res.setHeader("Cache-Control", "public, max-age=300, s-maxage=300");
        return res.status(200).json({
            roleName: adminRole?.name || "Admin Team",
            founderRoleName: founderRole?.name || "Founder Team",
            members: adminMembers,
            founderMembers,
            adminMembers,
        });
    } catch (error) {
        return res.status(500).json({ error: "Lỗi khi lấy Admin Team từ Discord.", details: error.message });
    }
}
