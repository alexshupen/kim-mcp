// kim_world: action path | save. Opening goes through the KimMCP_Editor handler.
void KimExec(KimMCP_ExecCtx ctx)
{
	WorldEditor we = Workbench.GetModule(WorldEditor);
	if (!we || !we.GetApi())
	{
		ctx.Out("error: World Editor not open, or play mode is running");
		return;
	}
	string path;
	we.GetApi().GetWorldPath(path);
	if (KimArg.S(ctx, "action") == "save" && !we.Save())
	{
		ctx.Out("error: Save returned false for " + path);
		return;
	}
	ctx.Out(path);
}
