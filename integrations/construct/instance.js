const SDK = globalThis.SDK;
SDK.Plugins.OpenGame_Services.Instance = class OpenGameInstance extends SDK.IInstanceBase {
  constructor(sdkType, instance) { super(sdkType, instance); }
};
