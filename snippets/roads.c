// kim_roads: compare road spline points with the ground. action check | fit | redo.
// End points are skipped: they sit on junctions and bridges.
// Loop variables have their own names and are set explicitly: a reused foreach name silently did nothing (2026-12-22).

class KimRoads
{
	WorldEditorAPI api;
	ref array<string> prefixes = {};
	float limit;

	bool Wanted(IEntitySource src)
	{
		if (!src)
			return false;
		string nm = src.GetName();
		foreach (string pre : prefixes)
		{
			if (nm.StartsWith(pre))
				return true;
		}
		return false;
	}

	// Points are stored relative to the road, so a turned road would be measured in the wrong place.
	bool Turned(IEntitySource src)
	{
		vector ang = vector.Zero;
		src.Get("angles", ang);
		return ang != vector.Zero;
	}

	BaseContainer Generator(string nm)
	{
		IEntitySource road = api.FindEntityByName(nm);
		if (!road)
			return null;
		for (int c = 0; c < road.GetNumChildren(); c++)
		{
			BaseContainer kid = road.GetChild(c);
			if (kid && kid.GetVarIndex("AdjustHeightMap") >= 0)
				return kid;
		}
		return null;
	}

	int SetAdjust(array<string> names, string val)
	{
		int n = 0;
		api.BeginEntityAction("kim_roads redo");
		foreach (string nm : names)
		{
			BaseContainer gen = Generator(nm);
			if (gen && api.SetVariableValue(gen, null, "AdjustHeightMap", val))
				n++;
		}
		api.EndEntityAction("kim_roads redo");
		return n;
	}
}

void KimExec(KimMCP_ExecCtx ctx)
{
	WorldEditor we = Workbench.GetModule(WorldEditor);
	if (!we || !we.GetApi())
	{
		ctx.Out("error: World Editor not open, or play mode is running");
		return;
	}
	KimRoads kr = new KimRoads();
	kr.api = we.GetApi();
	string prefixText = KimArg.S(ctx, "prefix");
	array<string> prefixList = {};
	prefixText.Split(" ", prefixList, true);
	kr.prefixes = prefixList;
	kr.limit = KimArg.F(ctx, "limit", 0.3);
	string action = KimArg.S(ctx, "action");
	float maxMove = KimArg.F(ctx, "maxMove", 3);
	int maxLines = KimArg.F(ctx, "max", 20);

	int roads = 0;
	int turned = 0;
	int sameName = 0;
	int points = 0;
	int off = 0;
	int tooFar = 0;
	array<string> offRoads = {};
	array<string> worst = {};
	array<float> worstSize = {};
	array<string> fitName = {};
	array<int> fitIndex = {};
	array<string> fitPos = {};

	int total = kr.api.GetEditorEntityCount();
	for (int i = 0; i < total; i++)
	{
		IEntitySource src = kr.api.GetEditorEntity(i);
		if (!kr.Wanted(src))
			continue;
		BaseContainerList pl = src.GetObjectArray("Points");
		if (!pl)
			continue;
		if (kr.Turned(src))
		{
			turned++;
			continue;
		}
		roads++;
		string nm = src.GetName();
		// Changes find the road by name, so of two roads with one name only the first may be changed.
		IEntitySource named = kr.api.FindEntityByName(nm);
		bool first = named && named.GetID() == src.GetID();
		if (!first)
			sameName++;
		vector origin = vector.Zero;
		src.Get("coords", origin);
		int roadOff = 0;
		float roadMax = 0;
		string roadAt = "";
		for (int k = 1; k < pl.Count() - 1; k++)
		{
			vector point = vector.Zero;
			pl.Get(k).Get("Position", point);
			float ground = 0;
			if (!kr.api.TryGetTerrainSurfaceY(origin[0] + point[0], origin[2] + point[2], ground))
				continue;
			points++;
			float diff = ground - origin[1] - point[1];
			float size = Math.AbsFloat(diff);
			if (size <= kr.limit)
				continue;
			roadOff++;
			if (size > roadMax)
			{
				roadMax = size;
				roadAt = "" + (origin[0] + point[0]) + " " + (origin[2] + point[2]) + " " + diff;
			}
			if (action != "fit" || !first)
				continue;
			if (size > maxMove)
			{
				tooFar++;
				continue;
			}
			point[1] = ground - origin[1];
			fitName.Insert(nm);
			fitIndex.Insert(k);
			fitPos.Insert(point.ToString(false));
		}
		if (roadOff == 0)
			continue;
		off += roadOff;
		if (first)
			offRoads.Insert(nm);
		worstSize.Insert(roadMax);
		worst.Insert("" + roadMax + " " + roadOff + " " + roadAt + " " + nm);
	}

	ctx.Out("roads=" + roads);
	ctx.Out("points=" + points);
	ctx.Out("off=" + off);
	ctx.Out("offRoads=" + worst.Count());
	ctx.Out("turnedSkipped=" + turned);
	ctx.Out("sameName=" + sameName);

	if (action == "fit")
	{
		int moved = 0;
		kr.api.BeginEntityAction("kim_roads fit");
		for (int m = 0; m < fitName.Count(); m++)
		{
			IEntitySource road = kr.api.FindEntityByName(fitName[m]);
			if (!road)
				continue;
			array<ref ContainerIdPathEntry> entry = {new ContainerIdPathEntry("Points", fitIndex[m])};
			if (kr.api.SetVariableValue(road, entry, "Position", fitPos[m]))
				moved++;
		}
		kr.api.EndEntityAction("kim_roads fit");
		ctx.Out("moved=" + moved);
		ctx.Out("tooFar=" + tooFar);
	}
	else if (action == "redo")
	{
		// Only roads that shape the ground now: a road with this switched off by hand stays off.
		array<string> todo = {};
		foreach (string cand : offRoads)
		{
			BaseContainer gen = kr.Generator(cand);
			bool on = false;
			if (gen && gen.Get("AdjustHeightMap", on) && on)
				todo.Insert(cand);
		}
		int switchedOff = kr.SetAdjust(todo, "0");
		int switchedOn = kr.SetAdjust(todo, "1");
		ctx.Out("redone=" + switchedOn);
		ctx.Out("notShapingGround=" + (offRoads.Count() - todo.Count()));
		if (switchedOn != todo.Count() || switchedOff != todo.Count())
			ctx.Out("error: of " + todo.Count() + " roads " + switchedOff + " were switched off and " + switchedOn + " on again; undo in World Editor or check AdjustHeightMap");
	}

	// Worst first.
	for (int w = 0; w < maxLines && worst.Count() > 0; w++)
	{
		int best = 0;
		for (int b = 1; b < worst.Count(); b++)
		{
			if (worstSize[b] > worstSize[best])
				best = b;
		}
		ctx.Out("worst " + worst[best]);
		worst.Remove(best);
		worstSize.Remove(best);
	}
}
