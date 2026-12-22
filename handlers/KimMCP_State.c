// KimMCP_State: report editor mode plus player character and camera state as plain values.
// Lets the agent check play results as numbers instead of capturing a GIF.
// Dev addon only. Never ship this folder in a release mod.

class KimMCP_StateRequest : JsonApiStruct
{
}

class KimMCP_StateResponse : JsonApiStruct
{
	string status;
	bool editorApi;     // WorldEditorAPI present: false while play mode runs
	bool playing;       // a player controller with a controlled entity exists
	bool inPlay;        // Game.InPlayMode(): true also on spawn screens where no player exists yet
	string charPos;
	string charYPR;
	int stance;         // ECharacterStance: 0 stand, 1 crouch, 2 prone
	bool weaponRaised;
	bool ads;
	bool sprinting;
	bool freeLook;
	bool thirdPerson;
	float lean;
	string camPos;
	string camYPR;
	float worldTime;

	void KimMCP_StateResponse()
	{
		RegV("status");
		RegV("editorApi");
		RegV("playing");
		RegV("inPlay");
		RegV("charPos");
		RegV("charYPR");
		RegV("stance");
		RegV("weaponRaised");
		RegV("ads");
		RegV("sprinting");
		RegV("freeLook");
		RegV("thirdPerson");
		RegV("lean");
		RegV("camPos");
		RegV("camYPR");
		RegV("worldTime");
	}
}

class KimMCP_State : NetApiHandler
{
	override JsonApiStruct GetRequest()
	{
		return new KimMCP_StateRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_StateResponse resp = new KimMCP_StateResponse();
		resp.status = "ok";

		WorldEditor we = Workbench.GetModule(WorldEditor);
		resp.editorApi = we && we.GetApi();

		ArmaReforgerScripted game = GetGame();
		if (!game)
			return resp;

		resp.inPlay = game.InPlayMode();

		BaseWorld world = game.GetWorld();
		if (world)
			resp.worldTime = world.GetWorldTime();

		PlayerController pc = game.GetPlayerController();
		if (!pc)
			return resp;

		IEntity ent = pc.GetControlledEntity();
		if (!ent)
			return resp;

		resp.playing = true;
		resp.charPos = ent.GetOrigin().ToString();
		resp.charYPR = ent.GetYawPitchRoll().ToString();

		ChimeraCharacter character = ChimeraCharacter.Cast(ent);
		if (character)
		{
			CharacterControllerComponent ctrl = character.GetCharacterController();
			if (ctrl)
			{
				resp.stance = ctrl.GetStance();
				resp.weaponRaised = ctrl.IsWeaponRaised();
				resp.ads = ctrl.IsWeaponADS();
				resp.sprinting = ctrl.IsSprinting();
				resp.freeLook = ctrl.IsFreeLookEnabled();
				resp.thirdPerson = ctrl.IsInThirdPersonView();
				resp.lean = ctrl.GetCurrentLeanAmount();
			}
		}

		CameraManager cm = game.GetCameraManager();
		if (cm)
		{
			CameraBase cam = cm.CurrentCamera();
			if (cam)
			{
				resp.camPos = cam.GetOrigin().ToString();
				resp.camYPR = cam.GetYawPitchRoll().ToString();
			}
		}

		return resp;
	}
}
