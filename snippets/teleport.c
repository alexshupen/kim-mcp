// kim_teleport: pos ("x y z"; y ignored when ground=1, default), yaw (deg, optional).
// Moves the vehicle when the player sits in one, else the character.
void KimExec(KimMCP_ExecCtx ctx)
{
	IEntity pl = KimArg.Player();
	if (!pl)
	{
		ctx.Out("error: no player");
		return;
	}

	IEntity target = CompartmentAccessComponent.GetVehicleIn(pl);
	if (!target)
		target = pl;

	vector pos = KimArg.V(ctx, "pos", target.GetOrigin());
	if (KimArg.F(ctx, "ground", 1) > 0)
		pos[1] = GetGame().GetWorld().GetSurfaceY(pos[0], pos[2]) + KimArg.F(ctx, "lift", 0.1);

	float yaw = KimArg.F(ctx, "yaw", target.GetYawPitchRoll()[0]);
	vector m[4];
	Math3D.AnglesToMatrix(Vector(yaw, 0, 0), m);
	m[3] = pos;

	BaseGameEntity bge = BaseGameEntity.Cast(target);
	if (bge)
		bge.Teleport(m);
	else
		target.SetWorldTransform(m);

	ctx.Out("moved " + KimArg.Prefab(target));
	ctx.Out("to " + pos.ToString() + " yaw " + yaw.ToString() + " (applied next frame)");
}
