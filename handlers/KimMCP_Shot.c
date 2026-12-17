// KimMCP_Shot: have the engine write a screenshot (BMP) itself.
// Unlike a window capture this should not need the Workbench window in front.

class KimMCP_ShotRequest : JsonApiStruct
{
	string path;  // engine path without extension, e.g. "$profile:KimMCP/shot1"

	void KimMCP_ShotRequest()
	{
		RegV("path");
	}
}

class KimMCP_ShotResponse : JsonApiStruct
{
	string status;
	string path;
	string message;

	void KimMCP_ShotResponse()
	{
		RegV("status");
		RegV("path");
		RegV("message");
	}
}

class KimMCP_Shot : NetApiHandler
{
	override JsonApiStruct GetRequest()
	{
		return new KimMCP_ShotRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_ShotRequest req = KimMCP_ShotRequest.Cast(request);
		KimMCP_ShotResponse resp = new KimMCP_ShotResponse();

		string path = req.path;
		if (path == "")
			path = "$profile:KimMCP/shot";

		FileIO.MakeDirectory("$profile:KimMCP");
		bool ok = System.MakeScreenshot(path);
		resp.path = path;
		if (ok)
		{
			resp.status = "ok";
			resp.message = "screenshot requested";
		}
		else
		{
			resp.status = "error";
			resp.message = "MakeScreenshot returned false";
		}
		return resp;
	}
}
