// kim_topview camera step (edit mode): put the World Editor camera height m above pos ("x z" or "x y z"),
// looking straight down (or along dir "x y z"). The server takes the screenshot after it.
void KimExec(KimMCP_ExecCtx ctx)
{
	WorldEditor we = Workbench.GetModule(WorldEditor);
	if (!we || !we.GetApi())
	{
		ctx.Out("error: World Editor API not available (edit mode only: stop play first)");
		return;
	}
	WorldEditorAPI api = we.GetApi();

	string ps = KimArg.S(ctx, "pos");
	ps.Replace(",", " ");
	array<string> parts = {};
	ps.Split(" ", parts, true);
	if (parts.Count() < 2)
	{
		ctx.Out("error: pos needs 'x z' or 'x y z'");
		return;
	}
	float x = parts[0].ToFloat();
	float z = parts[parts.Count() - 1].ToFloat();
	BaseWorld world = api.GetWorld();
	float ground = 0;
	if (world)
		ground = world.GetSurfaceY(x, z);
	vector pos = Vector(x, ground + KimArg.F(ctx, "height", 150), z);
	vector dir = KimArg.V(ctx, "dir", "0.0001 -1 0.0001");
	api.SetCamera(pos, dir.Normalized());
	ctx.Out("camera " + pos.ToString() + " dir " + dir.Normalized().ToString() + " ground " + ground.ToString());
}
