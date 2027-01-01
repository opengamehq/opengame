package io.opengame {
    import flash.events.EventDispatcher;
    import flash.external.ExternalInterface;
    import flash.utils.Dictionary;

    /** One client per SWF. All callbacks share its receiver. */
    public final class OpenGame extends EventDispatcher {
        private static var current:OpenGame;
        private var callbacks:Dictionary = new Dictionary();
        private var active:Boolean = false;
        private var started:Boolean = false;
        private var statsWatched:Boolean = false;
        private var latestStats:Object = null;

        public function OpenGame() {
            if (current != null) throw new Error("Reuse the existing OpenGame client.");
            if (!ExternalInterface.available) throw new Error("ExternalInterface is unavailable.");
            ExternalInterface.addCallback("__opengameReceive", receive);
            var attached:Object;
            try {
                attached = JSON.parse(String(ExternalInterface.call("OpenGameRuffle.attach", "__opengameReceive")));
                if (!attached.ok) throw new Error("OpenGame Ruffle host refused attachment.");
            } catch (error:Error) {
                ExternalInterface.addCallback("__opengameReceive", null);
                throw error;
            }
            active = true;
            current = this;
        }

        public function get environment():Object { ensureActive(); return JSON.parse(String(ExternalInterface.call("OpenGameRuffle.env"))); }
        public function get player():Object { ensureActive(); return JSON.parse(String(ExternalInterface.call("OpenGameRuffle.player"))); }

        public function request(operation:String, args:Object = null, done:Function = null):uint {
            ensureActive();
            var id:uint = uint(ExternalInterface.call("OpenGameRuffle.request", operation, JSON.stringify(args == null ? {} : args)));
            if (id == 0) throw new Error("The OpenGame request was not accepted.");
            if (done != null) callbacks[id] = done;
            return id;
        }

        /** The SDK keeps the options of the first call to reach it, so stats are asked for after this one
         *  (or after ready(), which starts it too), however early somebody listened for them. */
        public function init(done:Function = null, options:Object = null):uint {
            var id:uint = request("init", options, done);
            started = true;
            watchStats();
            return id;
        }
        public function ready():void {
            ensureActive();
            ExternalInterface.call("OpenGameRuffle.ready");
            started = true;
            watchStats();
        }
        private function watchStats():void {
            if (!started || statsWatched || !hasEventListener(OpenGameEvent.STATS)) return;
            statsWatched = true;
            request("stats.watch");
        }
        public function track(name:String, props:Object = null, done:Function = null):uint {
            return request("track", {name: name, props: props == null ? {} : props}, done);
        }
        public function openLink(url:String, done:Function = null):uint { return request("openLink", {url: url}, done); }
        public function requestFullscreen(done:Function = null):uint { return request("fullscreen", null, done); }
        public function requestSignIn(done:Function = null):uint { return request("signIn", null, done); }
        public function leaderboard(key:String):Leaderboard { return new Leaderboard(this, key); }
        // The id must be one opengame.json declares. An unlock is the game's claim, labelled game_reported.
        public function unlockAchievement(id:String, done:Function = null):uint { return request("achievements.unlock", {id: id}, done); }
        public function achievements(done:Function):uint { return request("achievements.list", null, done); }

        public function saveSlot(name:String, version:uint = 1):SaveSlot { return new SaveSlot(this, name, version); }
        public function saves(done:Function):uint { return request("saves.list", null, done); }
        // Stats are declared in opengame.json. Use the call that matches the stat's op.
        public function statAdd(key:String, amount:Number, done:Function = null):uint { return request("stats.add", {key: key, value: amount}, done); }
        public function statMax(key:String, value:Number, done:Function = null):uint { return request("stats.max", {key: key, value: value}, done); }
        public function statMin(key:String, value:Number, done:Function = null):uint { return request("stats.min", {key: key, value: value}, done); }
        public function statSet(key:String, value:Number, done:Function = null):uint { return request("stats.set", {key: key, value: value}, done); }
        public function stats(done:Function):uint { return request("stats.get", null, done); }
        /** Listening for OpenGameEvent.STATS is all it takes: it comes once the stats are read, after init() or ready(), and again
         *  whenever one changes, here, on another device or because your server changed it. A listener
         *  added later is given what is known at once. */
        override public function addEventListener(type:String, listener:Function, useCapture:Boolean = false, priority:int = 0, useWeakReference:Boolean = false):void {
            super.addEventListener(type, listener, useCapture, priority, useWeakReference);
            if (type != OpenGameEvent.STATS || !active) return;
            if (!statsWatched) watchStats();
            else if (latestStats != null) listener(new OpenGameEvent(OpenGameEvent.STATS, "statsChanged", 0, latestStats));
        }

        private function receive(kind:String, id:uint, name:String, json:String):Boolean {
            if (!active) return false;
            var value:Object = JSON.parse(json);
            var event:OpenGameEvent = new OpenGameEvent(kind == "result" ? OpenGameEvent.RESULT : OpenGameEvent.CHANGE, name, id, value);
            if (kind == "result") {
                var done:Function = callbacks[id];
                delete callbacks[id];
                if (done != null) {
                    try { done(value); } catch (callbackError:Error) { trace("OpenGame request callback threw."); }
                }
            }
            try { dispatchEvent(event); } catch (listenerError:Error) { trace("OpenGame event listener threw."); }
            if (kind != "result" && name == "statsChanged") {
                latestStats = value.stats;
                try { dispatchEvent(new OpenGameEvent(OpenGameEvent.STATS, name, id, latestStats)); }
                catch (statsError:Error) { trace("OpenGame event listener threw."); }
            }
            return true;
        }

        public function dispose():void {
            if (!active) return;
            // Detach clears the bridge handler, so the host forwards nothing more.
            try { ExternalInterface.call("OpenGameRuffle.detach"); }
            catch (detachError:Error) { trace("OpenGame host was unavailable during disposal."); }
            finally {
                active = false;
                current = null;
                try { ExternalInterface.addCallback("__opengameReceive", null); }
                catch (removeError:Error) { trace("OpenGame receiver could not be removed."); }
            }
            var pending:Dictionary = callbacks;
            callbacks = new Dictionary();
            for each (var done:Function in pending) {
                try { done({ok: false, error: "disposed"}); } catch (ignored:Error) { /* Finish cancelling the other requests. */ }
            }
        }

        private function ensureActive():void {
            if (!active) throw new Error("The OpenGame client is disposed.");
        }
    }
}
