package com.shaonirfan.samonline.tv.data.repository

import com.shaonirfan.samonline.tv.data.local.LibraryStore
import com.shaonirfan.samonline.tv.data.model.Episode
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.MediaItem
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import com.shaonirfan.samonline.tv.player.PlayItem

data class PlaybackPlan(val queue: List<PlayItem>, val index: Int, val positionMs: Long?)

/** Turns "Play" on a movie/series folder into a concrete episode queue + resume point. */
class PlaybackResolver(
    private val catalog: CatalogRepository,
    private val library: LibraryStore,
) {
    suspend fun resolve(item: MediaItem): Result<PlaybackPlan> {
        if (item.isVideo) return Result.success(siblingsQueue(item.url, NameCleaner.displayTitle(item.title), item.poster))
        val content = catalog.loadFolder(item.url, item.title, item.poster).getOrElse { return Result.failure(it) }
        val title = content as? FolderContent.Title
            ?: return Result.failure(IllegalStateException("Nothing playable in this folder"))
        val last = library.lastWatchedUnder(Versions.of(item.url, item.title).map { it.url })
        if (last != null) {
            val plan = siblingsQueue(last.url, NameCleaner.displayTitle(title.item.title), title.item.poster)
            return Result.success(plan)
        }
        val firstEpisodes = when {
            title.files.isNotEmpty() -> title.files
            title.seasons.isNotEmpty() -> catalog.episodes(title.seasons.first()).getOrDefault(emptyList())
            else -> emptyList()
        }
        if (firstEpisodes.isEmpty()) return Result.failure(IllegalStateException("No video files found"))
        return Result.success(PlaybackPlan(toQueue(firstEpisodes, title.item), 0, null))
    }

    private class Numbers(val season: Int?, val episode: Int?)

    private fun numbers(url: String): Numbers {
        val file = NameCleaner.decode(url.substringAfterLast('/'))
        Regex("""(?i)s(\d{1,2})\s*[ ._-]*e(\d{1,3})""").find(file)?.let { return Numbers(it.groupValues[1].toInt(), it.groupValues[2].toInt()) }
        val folder = NameCleaner.decode(url.substringBeforeLast('/').substringAfterLast('/'))
        val season = Regex("""(?i)(?:season|\bs)\s*(\d{1,2})\b""").find(folder)?.groupValues?.get(1)?.toInt()
        val episode = Regex("""^Episode (\d+)$""").find(NameCleaner.episodeLabel(file, 0))?.groupValues?.get(1)?.toInt()?.takeIf { it > 0 }
        return Numbers(season, episode)
    }

    /** The same film or episode in another copy of the title. Fails when that copy doesn't have it. */
    suspend fun sameOn(version: Version, playingUrl: String, poster: String?, at: Int): Result<PlaybackPlan> {
        val c = catalog.loadFolder(version.url, version.title, poster).getOrElse { return Result.failure(it) } as? FolderContent.Title
            ?: return Result.failure(IllegalStateException("Nothing playable there"))
        if (Servers.categoryFor(playingUrl)?.isSeries != true && c.files.isNotEmpty() && c.seasons.isEmpty()) {
            return Result.success(PlaybackPlan(toQueue(c.files, c.item), if (at in c.files.indices) at else 0, null))
        }
        val want = numbers(playingUrl)
        val lists = c.seasons
            .filter { s -> want.season == null || Regex("\\d{1,2}").find(NameCleaner.displayTitle(s.name))?.value?.toInt() == want.season }
            .map { catalog.episodes(it).getOrDefault(emptyList()) }
        for (eps in listOf(c.files) + lists) {
            val i = eps.indexOfFirst { e ->
                val n = numbers(e.url)
                want.episode != null && n.episode == want.episode && (n.season == null || want.season == null || n.season == want.season)
            }
            if (i >= 0) return Result.success(PlaybackPlan(toQueue(eps, c.item), i, null))
        }
        val first = (listOf(c.files) + lists).firstOrNull { it.isNotEmpty() }
        if (want.episode == null && first != null && at in first.indices) return Result.success(PlaybackPlan(toQueue(first, c.item), at, null))
        return Result.failure(IllegalStateException("This episode isn't on ${version.server}"))
    }

    fun toQueue(episodes: List<Episode>, title: MediaItem): List<PlayItem> =
        episodes.map {
            PlayItem(
                url = it.url,
                title = it.title,
                seriesTitle = NameCleaner.displayTitle(title.title),
                parentUrl = DirectoryScraper.folderUrl(title.url),
                poster = title.poster,
            )
        }

    /** Queue = every video in the file's folder, starting at that file, resuming its saved position. */
    suspend fun siblingsQueue(videoUrl: String, seriesTitle: String, poster: String?): PlaybackPlan {
        val folder = DirectoryScraper.parentUrl(videoUrl)
        val videos = DirectoryScraper.list(folder).getOrNull().orEmpty()
            .filter { it.isVideo }
            .sortedWith(compareBy(CatalogRepository.naturalOrder) { it.name })
        val many = videos.size > 2
        // Season folders belong to the series folder one level up.
        val parent = if (catalog.isSeasonName(folder.trimEnd('/').substringAfterLast('/'))) DirectoryScraper.parentUrl(folder) else folder
        val queue = videos.mapIndexed { i, v ->
            PlayItem(
                url = v.url,
                title = if (many) NameCleaner.episodeLabel(v.name, i + 1) else NameCleaner.displayTitle(v.name),
                seriesTitle = seriesTitle,
                parentUrl = parent,
                poster = poster ?: catalog.cachedPoster(parent) ?: catalog.cachedPoster(folder),
            )
        }.ifEmpty {
            listOf(PlayItem(videoUrl, NameCleaner.displayTitle(videoUrl.substringAfterLast('/')), seriesTitle, parent, poster))
        }
        val index = queue.indexOfFirst { it.url == videoUrl }.coerceAtLeast(0)
        val saved = library.progressFor(videoUrl)?.takeIf { it.isInProgress }?.positionMs
        return PlaybackPlan(queue, index, saved)
    }
}
