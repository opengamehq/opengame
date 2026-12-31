package io.opengame {
    /** One place a player's progress is kept. version is the number of your own save format: raise
     *  it when the shape changes. What load gives carries the version that wrote it. */
    public final class SaveSlot {
        private var client:OpenGame;
        private var name:String;
        private var version:uint;

        public function SaveSlot(client:OpenGame, name:String, version:uint) { this.client = client; this.name = name; this.version = version; }
        /** value is null when there is no save. When ok is false there is no telling, and a new game
         *  begun then never replaces the player's save. */
        public function load(done:Function):uint { return client.request("saves.load", {slot: name, version: version}, done); }
        public function save(data:Object, label:String = null, done:Function = null):uint {
            var args:Object = {slot: name, version: version, data: data};
            if (label != null) args.label = label;
            return client.request("saves.save", args, done);
        }
        public function flush(done:Function = null):uint { return client.request("saves.flush", {slot: name, version: version}, done); }
        public function clear(done:Function = null):uint { return client.request("saves.clear", {slot: name, version: version}, done); }
        /** Say that this game reads the saveReplaced change for this slot. Without it the page starts
         *  the game again when another save takes this one's place. */
        public function watch(done:Function = null):uint { return client.request("saves.watch", {slot: name, version: version}, done); }
    }
}
