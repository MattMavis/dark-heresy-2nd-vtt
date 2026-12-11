/** Fading shooter → target arrows for group attacks, drawn on every client viewing the scene. */

const DURATION_MS = 8000;

/** Collapse attacks into one arrow per shooter→target pair, counting repeats. */
export function aggregateFireLines(attacks) {
    const byPair = new Map();
    for (const { from, to } of attacks) {
        const key = `${from}>${to}`;
        byPair.set(key, { from, to, count: (byPair.get(key)?.count ?? 0) + 1 });
    }
    return [...byPair.values()];
}

export function drawFireLines(sceneId, lines) {
    if (!canvas.ready || canvas.scene?.id !== sceneId || !lines?.length) return;
    const g = new PIXI.Container();
    const gfx = g.addChild(new PIXI.Graphics());
    const size = canvas.grid.size;
    for (const { from, to, count } of lines) {
        const a = canvas.tokens.get(from);
        const b = canvas.tokens.get(to);
        if (!a || !b || (!game.user.isGM && (a.document.hidden || !a.visible))) continue;
        const [p, q] = [a.center, b.center];
        const ang = Math.atan2(q.y - p.y, q.x - p.x);
        const tip = { x: q.x - Math.cos(ang) * size * 0.45 * b.document.width, y: q.y - Math.sin(ang) * size * 0.45 * b.document.height };
        const head = size * 0.25;
        gfx.lineStyle(size * 0.06, 0xd0202a, 0.9).moveTo(p.x, p.y).lineTo(tip.x, tip.y);
        gfx.beginFill(0xd0202a, 0.9).lineStyle(0)
            .drawPolygon([tip.x, tip.y,
                tip.x - head * Math.cos(ang - 0.45), tip.y - head * Math.sin(ang - 0.45),
                tip.x - head * Math.cos(ang + 0.45), tip.y - head * Math.sin(ang + 0.45)])
            .endFill();
        if (count > 1) {
            const label = g.addChild(new PreciseText(`×${count}`, Object.assign(CONFIG.canvasTextStyle.clone(), { fontSize: size * 0.3, fill: 0xffffff })));
            label.anchor.set(0.5);
            label.position.set((p.x + tip.x) / 2, (p.y + tip.y) / 2);
        }
    }
    canvas.controls.addChild(g);
    const start = performance.now();
    const fade = () => {
        const t = (performance.now() - start) / DURATION_MS;
        if (t >= 1 || g.destroyed) {
            canvas.app.ticker.remove(fade);
            if (!g.destroyed) g.destroy({ children: true });
            return;
        }
        g.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
    };
    canvas.app.ticker.add(fade);
}
