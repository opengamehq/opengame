package {
    import flash.display.Sprite;
    import flash.display.Stage;
    import flash.events.Event;
    import flash.events.KeyboardEvent;
    import flash.text.TextField;
    import flash.text.TextFormat;
    import io.opengame.OpenGame;
    import io.opengame.OpenGameEvent;

    [SWF(width="640", height="480", frameRate="30", backgroundColor="#111111")]
    public class Main extends Sprite {
        private var og:OpenGame;
        private var gameStage:Stage;
        private var canScores:Boolean = false;
        private var score:int = 0;
        private var output:TextField = new TextField();
        private var status:String = "Connecting…";

        public function Main() {
            if (stage) start(); else addEventListener(Event.ADDED_TO_STAGE, start);
        }

        private function start(event:Event = null):void {
            removeEventListener(Event.ADDED_TO_STAGE, start);
            gameStage = stage;
            output.defaultTextFormat = new TextFormat("_sans", 22, 0xFFFFFF);
            output.width = 600; output.height = 400; output.x = 20; output.y = 20;
            output.multiline = true; output.wordWrap = true;
            addChild(output);
            try {
                og = new OpenGame();
                og.addEventListener(OpenGameEvent.CHANGE, changed);
                og.init(function(result:Object):void {
                    status = result.ok ? "Ready" : String(result.reason || result.error);
                    if (result.ok) {
                        refreshCapabilities();
                    }
                    draw();
                    // Let the rendered example reach its first frame before signalling ready.
                    addEventListener(Event.ENTER_FRAME, firstFrame);
                });
                stage.addEventListener(KeyboardEvent.KEY_UP, keyUp);
                addEventListener(Event.REMOVED_FROM_STAGE, removed);
            } catch (error:Error) { status = "OpenGame is unavailable. Check the HTML host."; }
            draw();
        }

        private function firstFrame(event:Event):void {
            removeEventListener(Event.ENTER_FRAME, firstFrame);
            if (og) og.ready();
        }

        private function changed(event:OpenGameEvent):void {
            if (event.name == "pause") status = event.value ? "Paused" : "Ready";
            draw();
        }

        private function keyUp(event:KeyboardEvent):void {
            if (!og) return;
            refreshCapabilities();
            if (event.keyCode == 32) { score++; status = "Point added"; }
            else if (event.keyCode == 83 && canScores) og.leaderboard("score").submit(score, function(result:Object):void {
                status = !result.ok ? String(result.reason || result.error) : result.value.state == "rejected" ? "Score not accepted" : "Score submitted"; draw();
            });
            draw();
        }

        private function draw():void {
            refreshCapabilities();
            output.text = "OpenGame / Ruffle\n\nSpace: add a point\n" +
                (canScores ? "S: submit score\n" : "") +
                "\nScore: " + score + "\n" + status;
        }

        private function refreshCapabilities():void {
            if (!og) return;
            var environment:Object = og.environment;
            canScores = environment.capabilities.indexOf("leaderboards") >= 0;
        }

        private function removed(event:Event):void {
            removeEventListener(Event.ENTER_FRAME, firstFrame);
            removeEventListener(Event.REMOVED_FROM_STAGE, removed);
            gameStage.removeEventListener(KeyboardEvent.KEY_UP, keyUp);
            if (og) og.dispose();
        }
    }
}
