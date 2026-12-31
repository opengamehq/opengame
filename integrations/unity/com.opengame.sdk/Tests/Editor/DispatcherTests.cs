using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using OpenGame.Bridge;

namespace OpenGame.Tests
{
    // Serial without saying so: Unity's runner never runs tests in parallel, and the NUnit it
    // bundles (3.5) has no [NonParallelizable], which stopped this assembly compiling.
    public sealed class DispatcherTests
    {
        [TearDown] public void Cleanup() { Dispatcher.Release(); OG.Reset(); }

        [Test] public async Task ResultSettlesOnlyItsOwnRequest()
        {
            var submitted = Dispatcher.Register<ScoreReceipt>(201);
            var other = Dispatcher.Register<object>(202);
            Dispatcher.Dispatch("result", 201, "board.submit", JObject.Parse("{'ok':true,'value':{'score':12,'state':'accepted','best':true}}"));
            var receipt = await submitted;
            Assert.That(receipt.ok, Is.True);
            Assert.That(receipt.value.score, Is.EqualTo(12));
            Assert.That(receipt.value.best, Is.True);
            Assert.That(other.IsCompleted, Is.False);
        }
        [Test] public async Task LoadedSaveReadsJsonAndBytes()
        {
            var json = Dispatcher.Register<LoadedSave>(211);
            Dispatcher.Dispatch("result", 211, "saves.load", JObject.Parse("{'ok':true,'value':{'data':{'level':3},'label':'World 3','savedAt':'2026-12-29T00:00:00.000Z','from':'cloud','version':2}}"));
            var save = (await json).value;
            Assert.That((int)save.data["level"], Is.EqualTo(3));
            Assert.That(save.version, Is.EqualTo(2));
            Assert.That(save.Bytes, Is.Null);
            var bytes = Dispatcher.Register<LoadedSave>(212);
            Dispatcher.Dispatch("result", 212, "saves.load", JObject.Parse("{'ok':true,'value':{'base64':'AP8K','savedAt':'2026-12-29T00:00:00.000Z','from':'browser','version':1}}"));
            Assert.That((await bytes).value.Bytes, Is.EqualTo(new byte[] { 0, 255, 10 }));
            var none = Dispatcher.Register<LoadedSave>(213);
            Dispatcher.Dispatch("result", 213, "saves.load", JObject.Parse("{'ok':true,'value':null}"));
            Assert.That((await none).value, Is.Null);
        }
        [Test] public async Task ASaveKeepsTextThatLooksLikeADate()
        {
            var pending = Dispatcher.Register<LoadedSave>(214);
            Dispatcher.Dispatch("result", 214, "saves.load", Dispatcher.Read("{\"ok\":true,\"value\":{\"data\":{\"when\":\"2026-12-29T00:00:00.000Z\"},\"savedAt\":\"2026-12-29T01:02:03.004Z\",\"from\":\"cloud\",\"version\":1}}"));
            var save = (await pending).value;
            Assert.That(save.savedAt, Is.EqualTo("2026-12-29T01:02:03.004Z"));
            Assert.That(save.data.ToString(Newtonsoft.Json.Formatting.None), Is.EqualTo("{\"when\":\"2026-12-29T00:00:00.000Z\"}"));
        }
        [Test] public void StatsReachEveryListenerAndOneAddedLater()
        {
            double first = 0, second = 0;
            Stats.Changed += stats => first = (double)stats["xp"];
            Dispatcher.Dispatch("event", 0, "statsChanged", JObject.Parse("{'stats':{'xp':40}}"));
            Assert.That(first, Is.EqualTo(40));
            Stats.Changed += stats => second = (double)stats["xp"];
            Assert.That(second, Is.EqualTo(40));
            Dispatcher.Dispatch("event", 0, "statsChanged", JObject.Parse("{'stats':{'xp':45}}"));
            Assert.That(new[] { first, second }, Is.EqualTo(new double[] { 45, 45 }));
        }
        [Test] public async Task ReleaseSettlesPendingRequestsAndIgnoresLateResults()
        {
            var pending = Dispatcher.Register<object>(203);
            Dispatcher.Release();
            var result = await pending;
            Assert.That(result.ok, Is.False);
            Assert.That(result.error, Is.EqualTo("unavailable"));
            // A result the old session answers after shutdown has no owner and must not throw.
            Assert.DoesNotThrow(() => Dispatcher.Dispatch("result", 203, "board.submit", JObject.Parse("{'ok':true,'value':null}")));
        }
        [Test] public void DottedWebOutputDirectoryReceivesBridge()
        {
            var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), System.Guid.NewGuid().ToString());
            System.IO.Directory.CreateDirectory(root);
            try
            {
                var output = System.IO.Path.Combine(root, "Web.v1");
                System.IO.Directory.CreateDirectory(output);
                var source = System.IO.Path.Combine(root, "source.js");
                System.IO.File.WriteAllText(source, "shared SDK bytes");
                System.IO.File.WriteAllText(source + ".LEGAL.txt", "dependency notice");
                OpenGame.Editor.BridgeCopy.CopyBridge(source, output);
                Assert.That(System.IO.File.ReadAllText(System.IO.Path.Combine(output, "opengame-bridge.js")), Is.EqualTo("shared SDK bytes"));
                Assert.That(System.IO.File.ReadAllText(System.IO.Path.Combine(output, "opengame-bridge.js.LEGAL.txt")), Is.EqualTo("dependency notice"));
                Assert.That(System.IO.File.Exists(System.IO.Path.Combine(root, "opengame-bridge.js")), Is.False);
            }
            finally { System.IO.Directory.Delete(root, true); }
        }
        [Test] public void AnyFirstApiInstallsGlobalStateListener()
        {
            OG.Reset();
            Dispatcher.Ensure(); // Off-web is still unavailable, but global routing exists before install.
            Dispatcher.Dispatch("event", 0, "pause", new JValue(true));
            Dispatcher.Dispatch("event", 0, "mute", new JValue(true));
            Assert.That(OG.IsPaused, Is.True);
            Assert.That(OG.HostMuted, Is.True);
        }
    }
}
