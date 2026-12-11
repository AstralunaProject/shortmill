/**
 * Background music catalogue. The tracks come from the YouTube Audio Library
 * (free to use, including in monetized videos, no attribution required) and
 * were curated by short-video-maker (MIT, (c) 2025 David Gyori).
 * They are not shipped in this repository: `shortmill fetch-music` (or the
 * first render that needs one) downloads them from that repository, pinned to
 * one commit, and checks each file against the sha256 below.
 */
export interface Track {
  file: string;
  start: number;
  end: number;
  mood: string;
  size: number;
  sha256: string;
}

export const MUSIC_SOURCE_COMMIT = "42b6ab0231f2af93b0631da20dbcbac5f46bfd2b";
export const MUSIC_SOURCE_BASE = `https://raw.githubusercontent.com/gyoridavid/short-video-maker/${MUSIC_SOURCE_COMMIT}/static/music/`;

export const TRACKS: readonly Track[] = [
  { file: "Sly Sky - Telecasted.mp3", start: 0, end: 152, mood: "melancholic", size: 1915968, sha256: "9e408c01a422abc234e407295740347d7a831cfc114995272309ae578294b9e8" },
  { file: "No.2 Remembering Her - Esther Abrami.mp3", start: 2, end: 134, mood: "melancholic", size: 1727573, sha256: "8503df3e61a6290037c7b2e5e36c1cab6fa7e2c74d74b490b3b07a62c86fc09b" },
  { file: "Champion - Telecasted.mp3", start: 0, end: 142, mood: "chill", size: 1751397, sha256: "8c930b57cb0e8146b8e1c7ac4941a59c23ce06fb45d028f561450bbd010fb39a" },
  { file: "Oh Please - Telecasted.mp3", start: 0, end: 154, mood: "chill", size: 1947002, sha256: "5174ce5016ce824ed1329b5aa28961a42fe1acca47f7008494f53b6f4cc710bc" },
  { file: "Jetski - Telecasted.mp3", start: 0, end: 142, mood: "uneasy", size: 1802806, sha256: "7054bb7371f10601ddbafc02c42a116b3792459f752505408345a8216b95933d" },
  { file: "Phantom - Density & Time.mp3", start: 0, end: 178, mood: "uneasy", size: 2167684, sha256: "5b29026275c5707f9eeda72b63eee835ddc47291fe15602530f2012c2ea2537e" },
  { file: "On The Hunt - Andrew Langdon.mp3", start: 0, end: 95, mood: "uneasy", size: 1152670, sha256: "9686ecbaaf9a7ce6ddaf1aed182ab883d12dd2f2e966225c5f1b7bdff4067c39" },
  { file: "Name The Time And Place - Telecasted.mp3", start: 0, end: 142, mood: "excited", size: 1791208, sha256: "f24a708a6e1c9f692a5ca2dc93afb5c54fa3449411834621d43d18c9ab01cdf0" },
  { file: "Delayed Baggage - Ryan Stasik.mp3", start: 3, end: 108, mood: "euphoric/high", size: 1370218, sha256: "a95b53a89fd0ace25d880337d7068be44af2b176e4e97d723e7ed50c1c5bbd80" },
  { file: "Like It Loud - Dyalla.mp3", start: 4, end: 160, mood: "euphoric/high", size: 1988380, sha256: "6ca736b697e05c6e9430ef586e670e86828ef916b7a3cccf935a8f8f1a5d1dc4" },
  { file: "Organic Guitar House - Dyalla.mp3", start: 2, end: 160, mood: "euphoric/high", size: 1988380, sha256: "c5855965526e3ce3685dffff638404aed9a05ed7d1db286a5a000ebf71fc9cdc" },
  { file: "Honey, I Dismembered The Kids - Ezra Lipp.mp3", start: 2, end: 144, mood: "dark", size: 1885562, sha256: "30afe0545017a4f6b4f73981ac77ea9a3f8421bad947e3667ecbabe8ca376e95" },
  { file: "Night Hunt - Jimena Contreras.mp3", start: 0, end: 88, mood: "dark", size: 1086842, sha256: "f997bec6195a3059cab18ac9c3ee4306bd9040574c4db375fd04591de3ec59fc" },
  { file: "Curse of the Witches - Jimena Contreras.mp3", start: 0, end: 102, mood: "dark", size: 1226336, sha256: "2c02103fff292eadc79c81013f53b4be1f5aa2efca405649cd5fc1ed58fe3256" },
  { file: "Restless Heart - Jimena Contreras.mp3", start: 0, end: 94, mood: "sad", size: 1152670, sha256: "14f2a509b09b7a15e316b3b094f69da264ec84ec0a65adacece1e3c5a1a95a27" },
  { file: "Heartbeat Of The Wind - Asher Fulero.mp3", start: 0, end: 124, mood: "sad", size: 1540119, sha256: "cd5b46b86ab2991ec06d13b455f1af79867d4d695acd5fec9828b3a59de7dfc5" },
  { file: "Hopeless - Jimena Contreras.mp3", start: 0, end: 250, mood: "sad", size: 3028471, sha256: "26e0c4b8e407fb8e7c22f4ceeeeb4749bad620c5b58e89664d3c139d87d3b7bd" },
  { file: "Touch - Anno Domini Beats.mp3", start: 0, end: 165, mood: "happy", size: 2042924, sha256: "2f5dae3ddcec93488e24eacc135b58172ef0ea95d26b699b747b7f031656cd54" },
  { file: "Cafecito por la Manana - Cumbia Deli.mp3", start: 0, end: 184, mood: "happy", size: 2388680, sha256: "fced893aef0edb289f3b83734eb297466b4a81bb97c5cb9f037fdfc51e449b1c" },
  { file: "Aurora on the Boulevard - National Sweetheart.mp3", start: 0, end: 130, mood: "happy", size: 1672716, sha256: "1c3ac883ec261ca6350edcbaf4af803c621446503e0a7b8a194abfce74d646bf" },
  { file: "Buckle Up - Jeremy Korpas.mp3", start: 0, end: 128, mood: "angry", size: 1586826, sha256: "ca08e6d344bb9d491d5e58bada2231831cce85b7f8d28bf8c7284eb8fcb2b0c5" },
  { file: "Twin Engines - Jeremy Korpas.mp3", start: 0, end: 120, mood: "angry", size: 1505637, sha256: "1fa0a1bb512f1f8f64557c1b60a73d774ee6f8376f3ab5ee4df85b39ec95ed71" },
  { file: "Hopeful - Nat Keefe.mp3", start: 0, end: 175, mood: "hopeful", size: 2166430, sha256: "ff3b69ef1fde3eb9d909a6fbd2201f0a19eaa475bcd06eb7336ede03486ec903" },
  { file: "Hopeful Freedom - Asher Fulero.mp3", start: 1, end: 172, mood: "hopeful", size: 2118156, sha256: "a7fc2f3bc3ea56dc13352440bf0b2bbf714f1f5e1d4a5bc73e713c821ec1fd97" },
  { file: "Crystaline - Quincas Moreira.mp3", start: 0, end: 140, mood: "contemplative", size: 1736977, sha256: "55d833de4846cea810032fbcd67d38589fd3842787fbbd6f5fe63d66bc8d4a9a" },
  { file: "Final Soliloquy - Asher Fulero.mp3", start: 1, end: 178, mood: "contemplative", size: 2204360, sha256: "f9c6e7662e8fff552562bac2a1343ab86b6b1dd684a907a9abeae5c17ec15fd5" },
  { file: "Seagull - Telecasted.mp3", start: 0, end: 123, mood: "funny/quirky", size: 1516922, sha256: "fb61692738dce3171784fbcf512a7de60b0aed34ed735d42e562c7be59b66669" },
  { file: "Banjo Doops - Joel Cummins.mp3", start: 0, end: 98, mood: "funny/quirky", size: 1204079, sha256: "2db27dcc03d6c9e686c66298778a91ab8c83d58abc10a3f41826ee4e2d82eaf4" },
  { file: "Baby Animals Playing - Joel Cummins.mp3", start: 0, end: 124, mood: "funny/quirky", size: 1535417, sha256: "57011ecd4b2260d07155ae2bd7c69bb968e72baaa8a03ee0149c83f2f9ac31fa" },
  { file: "Sinister - Anno Domini Beats.mp3", start: 0, end: 215, mood: "dark", size: 2634754, sha256: "6c0c7b79de29c1c8bad70bb539f2869732a88a80c5caf8d0b06b4cc8b500863d" },
  { file: "Traversing - Godmode.mp3", start: 0, end: 95, mood: "dark", size: 1177748, sha256: "7eecdec09b692ed6ee80064062c7ba5a86c2ed814fa27cf8e60936d33620f6b0" },
];
