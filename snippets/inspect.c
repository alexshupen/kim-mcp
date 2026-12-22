// kim_inspect (play mode): look inside one entity.
// target = player (default) | vehicle (the one the player sits in) | aim (what the view centre hits) |
//          nearest (nearest entity whose prefab contains 'name', within radius, default 50 m around the player or center)
// Prints class, prefab, position, parent, children, every component, and the prefab's top-level attributes.
class KimNearestByName
{
	string name;
	vector center;
	IEntity best;
	float bestDist = 1e9;

	bool Cb(IEntity e)
	{
		if (!e.GetPrefabData() || e.GetParent())
			return true; // top-level only: otherwise 'uaz' finds a wheel before the vehicle
		string p = e.GetPrefabData().GetPrefabName();
		p.ToLower();
		if (!p.Contains(name))
			return true;
		float d = vector.Distance(e.GetOrigin(), center);
		if (d < bestDist)
		{
			bestDist = d;
			best = e;
		}
		return true;
	}
}

IEntity KimPickTarget(KimMCP_ExecCtx ctx)
{
	string target = KimArg.S(ctx, "target", "player");
	IEntity pl = KimArg.Player();
	if (target == "player")
		return pl;
	if (target == "vehicle")
	{
		if (!pl)
			return null;
		return CompartmentAccessComponent.GetVehicleIn(pl);
	}
	if (target == "aim")
	{
		// Terrain hits have no entity: say where the ray landed instead of a bare "no entity".
		CameraBase cam = GetGame().GetCameraManager().CurrentCamera();
		if (!cam)
			return null;
		vector m[4];
		cam.GetWorldTransform(m);
		TraceParam t = new TraceParam();
		t.Start = m[3];
		t.End = m[3] + m[2] * KimArg.F(ctx, "dist", 500);
		t.Flags = TraceFlags.ENTS | TraceFlags.WORLD;
		t.Exclude = pl;
		float frac = GetGame().GetWorld().TraceMove(t, null);
		if (!t.TraceEnt && frac < 1)
			ctx.Out(string.Format("aim hits terrain at %1 (%2 m), no entity", t.Start + (t.End - t.Start) * frac, vector.Distance(t.Start, t.End) * frac));
		else if (!t.TraceEnt)
			ctx.Out(string.Format("aim hits nothing within %1 m", KimArg.F(ctx, "dist", 500)));
		return t.TraceEnt;
	}
	if (target == "nearest")
	{
		KimNearestByName q = new KimNearestByName();
		q.name = KimArg.S(ctx, "name");
		q.name.ToLower();
		if (KimArg.Has(ctx, "center"))
			q.center = KimArg.V(ctx, "center");
		else if (pl)
			q.center = pl.GetOrigin();
		GetGame().GetWorld().QueryEntitiesBySphere(q.center, KimArg.F(ctx, "radius", 50), q.Cb, null, EQueryEntitiesFlags.ALL);
		return q.best;
	}
	return null;
}

void KimExec(KimMCP_ExecCtx ctx)
{
	IEntity e = KimPickTarget(ctx);
	if (!e)
	{
		ctx.Out("error: no entity for target " + KimArg.S(ctx, "target", "player"));
		return;
	}

	ctx.Out("class " + e.ClassName() + "  id " + e.GetID().ToString());
	ctx.Out("prefab " + KimArg.Prefab(e));
	ctx.Out("pos " + e.GetOrigin().ToString() + "  ypr " + e.GetYawPitchRoll().ToString());
	if (e.GetParent())
		ctx.Out("parent " + e.GetParent().ClassName() + " " + KimArg.Prefab(e.GetParent()));

	int children = 0;
	IEntity c = e.GetChildren();
	while (c)
	{
		children++;
		c = c.GetSibling();
	}
	ctx.Out("children " + children.ToString());

	array<Managed> comps = {};
	e.FindComponents(GenericComponent, comps);
	ctx.Out(string.Format("components %1", comps.Count()));
	foreach (Managed m : comps)
		ctx.Out("  " + m.ClassName());

	// Prefab attributes (top level). Final prefabs inherit nearly everything from parents, so print every plain
	// value and mark '*' the ones this prefab file sets itself. attr = name filter. Arrays/objects are skipped.
	if (KimArg.F(ctx, "attrs", 1) > 0 && e.GetPrefabData())
	{
		BaseContainer src = e.GetPrefabData().GetPrefab();
		if (src)
		{
			string filter = KimArg.S(ctx, "attr");
			filter.ToLower();
			int shown = 0;
			int skipped = 0;
			ctx.Out("prefab attributes (* = set in this prefab file):");
			for (int i = 0; i < src.GetNumVars(); i++)
			{
				string vn = src.GetVarName(i);
				string low = vn;
				low.ToLower();
				if (!filter.IsEmpty() && !low.Contains(filter))
					continue;
				string val;
				DataVarType dt = src.GetDataVarType(i);
				if (dt == DataVarType.INTEGER || dt == DataVarType.FLAGS)
				{
					int iv;
					src.Get(vn, iv);
					val = iv.ToString();
				}
				else if (dt == DataVarType.SCALAR)
				{
					float fv;
					src.Get(vn, fv);
					val = fv.ToString();
				}
				else if (dt == DataVarType.BOOLEAN)
				{
					bool bv;
					src.Get(vn, bv);
					val = bv.ToString();
				}
				else if (dt == DataVarType.VECTOR3)
				{
					vector vv;
					src.Get(vn, vv);
					val = vv.ToString();
				}
				else if (dt == DataVarType.STRING || dt == DataVarType.RESOURCE_NAME)
				{
					src.Get(vn, val);
					if (val.IsEmpty() && !src.IsVariableSetDirectly(vn))
					{
						skipped++; // empty script hooks (EOnFrame, ...) are noise
						continue;
					}
				}
				else
				{
					skipped++;
					continue;
				}
				string mark = " ";
				if (src.IsVariableSetDirectly(vn))
					mark = "*";
				ctx.Out("  " + mark + " " + vn + " = " + val);
				shown++;
			}
			ctx.Out(string.Format("  (%1 shown, %2 arrays/objects/empty skipped)", shown, skipped));
		}
	}
}
