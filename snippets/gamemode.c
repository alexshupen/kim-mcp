// kim_gamemode: what the running world sets up for play: game mode, factions, spawn points
// (position, faction), and the player's faction. Play mode.
void KimExec(KimMCP_ExecCtx ctx)
{
	BaseGameMode gm = GetGame().GetGameMode();
	if (gm)
		ctx.Out("gameMode " + gm.ClassName() + " " + KimArg.Prefab(gm));
	else
		ctx.Out("gameMode none");

	FactionManager fm = GetGame().GetFactionManager();
	if (fm)
	{
		array<Faction> factions = {};
		fm.GetFactionsList(factions);
		string fs;
		foreach (Faction f : factions)
			fs += f.GetFactionKey() + " ";
		ctx.Out(string.Format("factions %1: %2", factions.Count(), fs));
	}
	else
	{
		ctx.Out("factionManager none");
	}

	array<SCR_SpawnPoint> sps = SCR_SpawnPoint.GetSpawnPoints();
	if (sps)
	{
		ctx.Out(string.Format("spawnPoints %1", sps.Count()));
		int max = KimArg.F(ctx, "max", 50);
		foreach (int i, SCR_SpawnPoint sp : sps)
		{
			if (i >= max)
			{
				ctx.Out("  ...");
				break;
			}
			ctx.Out(string.Format("  %1 faction=%2 pos=%3 name=%4", i, sp.GetFactionKey(), sp.GetOrigin(), sp.GetSpawnPointName()));
		}
	}

	IEntity pl = KimArg.Player();
	if (pl)
	{
		FactionAffiliationComponent fa = FactionAffiliationComponent.Cast(pl.FindComponent(FactionAffiliationComponent));
		if (fa && fa.GetAffiliatedFaction())
			ctx.Out("playerFaction " + fa.GetAffiliatedFaction().GetFactionKey());
	}
}
