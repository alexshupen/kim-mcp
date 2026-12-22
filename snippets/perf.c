// kim_perf: fps, frame time and what is around the player (or pos) within radius (default 100 m).
class KimCounter
{
	int all;
	int vehicles;
	int characters;
	ref map<string, int> byPrefab = new map<string, int>();

	bool Cb(IEntity e)
	{
		all++;
		if (Vehicle.Cast(e))
			vehicles++;
		else if (ChimeraCharacter.Cast(e))
			characters++;
		if (e.GetPrefabData())
		{
			string p = e.GetPrefabData().GetPrefabName();
			byPrefab.Set(p, byPrefab.Get(p) + 1);
		}
		return true;
	}
}

void KimExec(KimMCP_ExecCtx ctx)
{
	ctx.Out(string.Format("fps %1", System.GetFPS()));
	BaseWorld world = GetGame().GetWorld();
	if (!world)
		return;
	ctx.Out(string.Format("timeSlice %1 ms", world.GetTimeSlice() * 1000));

	vector c;
	IEntity pl = KimArg.Player();
	if (KimArg.Has(ctx, "pos"))
		c = KimArg.V(ctx, "pos");
	else if (pl)
		c = pl.GetOrigin();
	else
		return;

	float r = KimArg.F(ctx, "radius", 100);
	KimCounter k = new KimCounter();
	world.QueryEntitiesBySphere(c, r, k.Cb, null, EQueryEntitiesFlags.ALL);
	ctx.Out(string.Format("within %1 m of %2: %3 entities, %4 vehicles, %5 characters", r, c, k.all, k.vehicles, k.characters));

	// Top prefabs by count
	int top = KimArg.F(ctx, "top", 10);
	for (int n = 0; n < top; n++)
	{
		string bestP;
		int bestC = 0;
		foreach (string p, int cnt : k.byPrefab)
		{
			if (cnt > bestC)
			{
				bestC = cnt;
				bestP = p;
			}
		}
		if (bestC == 0)
			break;
		ctx.Out(string.Format("  %1 x %2", bestC, bestP));
		k.byPrefab.Remove(bestP);
	}
}
