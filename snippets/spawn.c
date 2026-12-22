// kim_spawn: prefab, pos ("x y z", default: dist m in front of the player), yaw (deg, default: player's),
// ground=1 puts it on the surface.
void KimExec(KimMCP_ExecCtx ctx)
{
	string prefab = KimArg.S(ctx, "prefab");
	Resource res = Resource.Load(prefab);
	if (!res || !res.IsValid())
	{
		ctx.Out("error: cannot load prefab " + prefab);
		return;
	}

	BaseWorld world = GetGame().GetWorld();
	vector pos;
	float yaw = 0;
	IEntity pl = KimArg.Player();
	if (KimArg.Has(ctx, "pos"))
	{
		pos = KimArg.V(ctx, "pos");
	}
	else if (pl)
	{
		vector pm[4];
		pl.GetWorldTransform(pm);
		pos = pm[3] + pm[2] * KimArg.F(ctx, "dist", 6);
		yaw = pl.GetYawPitchRoll()[0];
	}
	else
	{
		ctx.Out("error: no pos and no player");
		return;
	}
	yaw = KimArg.F(ctx, "yaw", yaw);
	if (KimArg.F(ctx, "ground", 1) > 0)
		pos[1] = world.GetSurfaceY(pos[0], pos[2]) + KimArg.F(ctx, "lift", 0.3);

	EntitySpawnParams p = new EntitySpawnParams();
	p.TransformMode = ETransformMode.WORLD;
	Math3D.AnglesToMatrix(Vector(yaw, 0, 0), p.Transform);
	p.Transform[3] = pos;
	IEntity e = GetGame().SpawnEntityPrefab(res, world, p);
	if (!e)
	{
		ctx.Out("error: spawn failed");
		return;
	}
	ctx.Out("spawned " + KimArg.Prefab(e));
	ctx.Out("pos " + e.GetOrigin().ToString());
	ctx.Out("id " + e.GetID().ToString());
}
