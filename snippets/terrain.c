// kim_terrain: action bounds | heights (points "x z x z ...") | write (file = records of int32 tileX, int32 tileY,
// cells * float32). Files are opened for READ only.
void KimExec(KimMCP_ExecCtx ctx)
{
	WorldEditor we = Workbench.GetModule(WorldEditor);
	if (!we || !we.GetApi())
	{
		ctx.Out("error: World Editor not open, or play mode is running");
		return;
	}
	WorldEditorAPI api = we.GetApi();
	string action = KimArg.S(ctx, "action");
	string path;
	api.GetWorldPath(path);

	if (action == "bounds")
	{
		vector lo;
		vector hi;
		we.GetTerrainBounds(lo, hi);
		ctx.Out(path);
		ctx.Out(lo.ToString(false));
		ctx.Out(hi.ToString(false));
		return;
	}

	if (action == "heights")
	{
		array<string> nums = {};
		string pointText = KimArg.S(ctx, "points");
		pointText.Split(" ", nums, true);
		for (int i = 0; i + 1 < nums.Count(); i += 2)
		{
			float y = 0;
			if (api.TryGetTerrainSurfaceY(nums[i].ToFloat(), nums[i + 1].ToFloat(), y))
				ctx.Out("" + y);
			else
				ctx.Out("none");
		}
		return;
	}

	if (action != "write")
	{
		ctx.Out("error: unknown action " + action);
		return;
	}

	int cells = KimArg.F(ctx, "cells");
	string want = KimArg.S(ctx, "world");
	if (want.IsEmpty() || !path.Contains(want))
	{
		ctx.Out("error: the open world is " + path + ", not " + want);
		return;
	}
	FileHandle f = FileIO.OpenFile(KimArg.S(ctx, "file"), FileMode.READ);
	if (!f)
	{
		ctx.Out("error: cannot open " + KimArg.S(ctx, "file"));
		return;
	}
	int written = 0;
	string failed;
	api.BeginTerrainAction("kim_terrain write");
	while (true)
	{
		array<int> id = {};
		if (f.ReadArray(id, 4, 2) < 1 || id.Count() < 2)
			break;
		array<float> heights = {};
		f.ReadArray(heights, 4, cells);
		if (heights.Count() != cells)
		{
			failed += " short record at " + id[0] + "," + id[1];
			break;
		}
		if (api.SetTerrainSurfaceTile(0, id[0], id[1], heights))
			written++;
		else
			failed += " " + id[0] + "," + id[1];
	}
	api.EndTerrainAction("kim_terrain write");
	f.Close();
	ctx.Out("" + written);
	if (!failed.IsEmpty())
		ctx.Out("error: not written:" + failed);
}
