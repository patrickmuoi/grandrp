export default async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") return res.status(405).json({ error: "Method Not Allowed" });

    const host = process.env.FIVEM_SERVER_HOST || "103.183.121.130";
    const port = Number(process.env.FIVEM_SERVER_PORT || 30120);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return res.status(500).json({ error: "FIVEM_SERVER_PORT không hợp lệ." });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
        const response = await fetch(`http://${host}:${port}/dynamic.json`, {
            headers: { Accept: "application/json" },
            signal: controller.signal,
        });
        if (!response.ok) {
            return res.status(502).json({ error: `FiveM trả về HTTP ${response.status}.` });
        }

        const info = await response.json();
        const players = Number(info?.clients);
        const maxPlayers = Number(info?.sv_maxclients);
        if (!Number.isInteger(players) || players < 0 || !Number.isInteger(maxPlayers) || maxPlayers < 1) {
            return res.status(502).json({ error: "Phản hồi trạng thái FiveM không hợp lệ." });
        }

        return res.status(200).json({
            online: true,
            players,
            maxPlayers,
            checkedAt: new Date().toISOString(),
        });
    } catch (error) {
        console.error("FiveM status check failed:", error);
        return res.status(200).json({
            online: false,
            players: null,
            maxPlayers: null,
            checkedAt: new Date().toISOString(),
        });
    } finally {
        clearTimeout(timeout);
    }
}
