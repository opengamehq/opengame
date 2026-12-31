package io.opengame {
    import flash.events.Event;

    public final class OpenGameEvent extends Event {
        public static const RESULT:String = "opengameResult";
        public static const CHANGE:String = "opengameChange";
        /** The player's stats by key, in value. */
        public static const STATS:String = "opengameStats";
        public var name:String;
        public var id:uint;
        public var value:Object;

        public function OpenGameEvent(type:String, name:String, id:uint, value:Object) {
            super(type);
            this.name = name;
            this.id = id;
            this.value = value;
        }

        override public function clone():Event {
            return new OpenGameEvent(type, name, id, value);
        }
    }
}
