// kim_ai (play mode): AI groups for mission testing.
// action = state (default) | spawn | move | clear
//  spawn: prefab (group, default USSR light fire team), pos 'x y z' or dist m in front of the player (default 30)
//  move:  group = index from state (default 0 = nearest), pos, wp = waypoint prefab (default Move), wpRadius = arrival radius (default 5), keep=1 keeps old waypoints
//  clear: delete group index (or all=1) with its members
//  state: every AI group within radius (default 3000 m) of center (default player, else camera), nearest first: faction, alive/total, leader pos,
//         current waypoint and distance to it, each member's pos and stance.
class KimGroups
{
	ref array<SCR_AIGroup> groups = {};
	vector center;

	// Group entities have no bounds, so a sphere query never returns them: find AI characters and take their group.
	bool Cb(IEntity e)
	{
		if (!ChimeraCharacter.Cast(e))
			return true;
		AIControlComponent ai = AIControlComponent.Cast(e.FindComponent(AIControlComponent));
		if (!ai || !ai.GetAIAgent())
			return true;
		SCR_AIGroup g = SCR_AIGroup.Cast(ai.GetAIAgent().GetParentGroup());
		if (g && !groups.Contains(g))
			groups.Insert(g);
		return true;
	}

	void SortByDistance()
	{
		// selection sort: few groups
		for (int i = 0; i < groups.Count(); i++)
		{
			int best = i;
			for (int j = i + 1; j < groups.Count(); j++)
			{
				if (vector.Distance(Pos(groups[j]), center) < vector.Distance(Pos(groups[best]), center))
					best = j;
			}
			if (best != i)
				groups.SwapItems(i, best);
		}
	}

	static vector Pos(SCR_AIGroup g)
	{
		IEntity leader = g.GetLeaderEntity();
		if (leader)
			return leader.GetOrigin();
		return g.GetOrigin();
	}
}

// Search centre: pos, else the player, else the current camera (spawn screens leave no player).
vector KimCenter(KimMCP_ExecCtx ctx)
{
	if (KimArg.Has(ctx, "center"))
		return KimArg.V(ctx, "center");
	IEntity pl = KimArg.Player();
	if (pl)
		return pl.GetOrigin();
	CameraBase cam = GetGame().GetCameraManager().CurrentCamera();
	if (cam)
		return cam.GetOrigin();
	return vector.Zero;
}

KimGroups KimFindGroups(KimMCP_ExecCtx ctx)
{
	KimGroups k = new KimGroups();
	k.center = KimCenter(ctx);
	GetGame().GetWorld().QueryEntitiesBySphere(k.center, KimArg.F(ctx, "radius", 3000), k.Cb, null, EQueryEntitiesFlags.DYNAMIC); // characters are dynamic; skips trees and buildings
	k.SortByDistance();
	return k;
}

void KimAiState(KimMCP_ExecCtx ctx, KimGroups k)
{
	ctx.Out(string.Format("groups %1", k.groups.Count()));
	foreach (int i, SCR_AIGroup g : k.groups)
	{
		array<AIAgent> agents = {};
		g.GetAgents(agents);
		string faction = "?";
		if (g.GetFaction())
			faction = g.GetFaction().GetFactionKey();
		vector gp = KimGroups.Pos(g);
		ctx.Out(string.Format("[%1] %2 faction=%3 members=%4 leader=%5 dist=%6", i, KimArg.Prefab(g), faction, agents.Count(), gp, vector.Distance(gp, k.center)));

		AIWaypoint wp = g.GetCurrentWaypoint();
		if (wp)
			ctx.Out(string.Format("    waypoint %1 at %2 dist=%3 radius=%4", wp.ClassName(), wp.GetOrigin(), vector.Distance(gp, wp.GetOrigin()), wp.GetCompletionRadius()));
		else
			ctx.Out("    no waypoint");

		foreach (AIAgent a : agents)
		{
			IEntity ch = a.GetControlledEntity();
			if (!ch)
				continue;
			string extra;
			ChimeraCharacter cc = ChimeraCharacter.Cast(ch);
			if (cc && cc.GetCharacterController())
				extra = string.Format(" stance=%1 dead=%2", cc.GetCharacterController().GetStance(), cc.GetCharacterController().IsDead());
			ctx.Out("    member " + ch.GetOrigin().ToString() + extra);
		}
	}
}

void KimExec(KimMCP_ExecCtx ctx)
{
	string action = KimArg.S(ctx, "action", "state");
	IEntity pl = KimArg.Player();
	if (!GetGame().GetAIWorld())
	{
		ctx.Out("error: this world has no AIWorld entity, AI groups cannot spawn members. Use a mission world (Coop_CombatOps_Arland, CAH_*). Do NOT spawn SCR_AIWorld at runtime: no navmesh (AI never moves) and Workbench crashed on the next world load (2026-12-22)");
		return;
	}

	if (action == "spawn")
	{
		string prefab = KimArg.S(ctx, "prefab", "Prefabs/Groups/OPFOR/Group_USSR_LightFireTeam.et");
		Resource res = Resource.Load(prefab);
		if (!res || !res.IsValid())
		{
			ctx.Out("error: cannot load " + prefab);
			return;
		}
		vector pos;
		if (KimArg.Has(ctx, "pos"))
		{
			pos = KimArg.V(ctx, "pos");
		}
		else if (pl)
		{
			vector pm[4];
			pl.GetWorldTransform(pm);
			pos = pm[3] + pm[2] * KimArg.F(ctx, "dist", 30);
		}
		else
		{
			ctx.Out("error: no player: give pos");
			return;
		}
		pos[1] = GetGame().GetWorld().GetSurfaceY(pos[0], pos[2]);
		EntitySpawnParams p = new EntitySpawnParams();
		p.TransformMode = ETransformMode.WORLD;
		p.Transform[3] = pos;
		IEntity g = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), p);
		if (!g)
		{
			ctx.Out("error: spawn failed");
			return;
		}
		ctx.Out("spawned " + KimArg.Prefab(g) + " at " + pos.ToString() + " (members appear over the next frames; check with state)");
		return;
	}

	KimGroups k = KimFindGroups(ctx);

	if (action == "move")
	{
		int gi = KimArg.F(ctx, "group", 0);
		if (gi < 0 || gi >= k.groups.Count())
		{
			ctx.Out(string.Format("error: no group %1 (have %2)", gi, k.groups.Count()));
			return;
		}
		SCR_AIGroup grp = k.groups[gi];
		if (!KimArg.Has(ctx, "pos"))
		{
			ctx.Out("error: move needs pos 'x y z'");
			return;
		}
		Resource wres = Resource.Load(KimArg.S(ctx, "wp", "Prefabs/AI/Waypoints/AIWaypoint_Move.et"));
		if (!wres || !wres.IsValid())
		{
			ctx.Out("error: bad waypoint prefab");
			return;
		}
		if (KimArg.F(ctx, "keep", 0) <= 0)
		{
			array<AIWaypoint> old = {};
			grp.GetWaypoints(old);
			foreach (AIWaypoint o : old)
			{
				grp.RemoveWaypoint(o);
				SCR_EntityHelper.DeleteEntityAndChildren(o);
			}
		}
		vector wpos = KimArg.V(ctx, "pos");
		wpos[1] = GetGame().GetWorld().GetSurfaceY(wpos[0], wpos[2]);
		EntitySpawnParams wp = new EntitySpawnParams();
		wp.TransformMode = ETransformMode.WORLD;
		wp.Transform[3] = wpos;
		AIWaypoint w = AIWaypoint.Cast(GetGame().SpawnEntityPrefab(wres, GetGame().GetWorld(), wp));
		if (!w)
		{
			ctx.Out("error: waypoint spawn failed");
			return;
		}
		w.SetCompletionRadius(KimArg.F(ctx, "wpRadius", 5)); // not "radius": that is the group search radius
		grp.AddWaypoint(w);
		ctx.Out(string.Format("group %1 -> %2 waypoint at %3", gi, w.ClassName(), wpos));
		return;
	}

	if (action == "clear")
	{
		int removed = 0;
		foreach (int i, SCR_AIGroup g : k.groups)
		{
			if (KimArg.F(ctx, "all", 0) <= 0 && i != KimArg.F(ctx, "group", 0))
				continue;
			array<AIAgent> agents = {};
			g.GetAgents(agents);
			foreach (AIAgent a : agents)
			{
				if (a.GetControlledEntity())
					SCR_EntityHelper.DeleteEntityAndChildren(a.GetControlledEntity());
			}
			SCR_EntityHelper.DeleteEntityAndChildren(g);
			removed++;
		}
		ctx.Out(string.Format("removed %1 group(s)", removed));
		return;
	}

	KimAiState(ctx, k);
}
