// kim_aim: what the rendered camera looks at: a ray from the camera (default 1000 m) and what it hits.
// For weapon work: where the shot should land vs where the crosshair is.
void KimExec(KimMCP_ExecCtx ctx)
{
	CameraBase cam = GetGame().GetCameraManager().CurrentCamera();
	if (!cam)
	{
		ctx.Out("error: no camera (play mode only)");
		return;
	}
	vector m[4];
	cam.GetWorldTransform(m);
	float len = KimArg.F(ctx, "dist", 1000);

	TraceParam t = new TraceParam();
	t.Start = m[3];
	t.End = m[3] + m[2] * len;
	t.Flags = TraceFlags.WORLD | TraceFlags.ENTS;
	t.Exclude = KimArg.Player();
	float frac = GetGame().GetWorld().TraceMove(t, null);

	ctx.Out("cam " + m[3].ToString() + " dir " + m[2].ToString());
	if (frac >= 1)
	{
		ctx.Out("hit nothing within " + len.ToString() + " m");
		return;
	}
	vector hit = t.Start + (t.End - t.Start) * frac;
	ctx.Out("hit " + hit.ToString() + " dist " + (len * frac).ToString());
	if (t.TraceEnt)
		ctx.Out("entity " + t.TraceEnt.ClassName() + " " + KimArg.Prefab(t.TraceEnt));
}
