package com.shaonirfan.samonline.tv.ui.screens.details

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.shaonirfan.samonline.tv.AppContainer
import com.shaonirfan.samonline.tv.TestLog
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.download.EnqueueResult
import com.shaonirfan.samonline.tv.data.model.Episode
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.MediaItem
import com.shaonirfan.samonline.tv.data.model.SavedTitle
import com.shaonirfan.samonline.tv.data.model.WatchProgress
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.repository.PlaybackPlan
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

sealed interface FolderUiState {
    data object Loading : FolderUiState
    data class Error(val message: String) : FolderUiState
    data class Grid(val items: List<MediaItem>) : FolderUiState
    data class Details(
        val content: FolderContent.Title,
        val seasonIndex: Int = 0,
        val episodes: List<Episode> = emptyList(),
        val episodesLoading: Boolean = false,
        val related: List<MediaItem> = emptyList(),
    ) : FolderUiState
}

class FolderViewModel(
    private val container: AppContainer,
    val url: String,
    val title: String,
    private val posterHint: String?,
) : ViewModel() {

    private val _state = MutableStateFlow<FolderUiState>(FolderUiState.Loading)
    val state: StateFlow<FolderUiState> = _state.asStateFlow()

    val isSaved: StateFlow<Boolean> = container.library.myList
        .map { list -> list.any { it.url == DirectoryScraper.folderUrl(url) } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, container.library.isSaved(DirectoryScraper.folderUrl(url)))

    val progress: StateFlow<Map<String, WatchProgress>> = container.library.progress

    private var seasonJob: Job? = null

    init {
        load()
    }

    /**
     * Cache-first: the saved listing (if any) is shown immediately, then the servers are asked
     * for a fresh one, which replaces it only if something changed. Offline, the saved copy stays.
     */
    fun load() {
        val started = System.currentTimeMillis()
        viewModelScope.launch {
            val saved = container.catalog.loadFolder(url, title, posterHint, cacheOnly = true).getOrNull()
            if (saved != null) apply(saved, "cache", started) else _state.value = FolderUiState.Loading
            container.catalog.loadFolder(url, title, posterHint)
                .onSuccess { fresh -> if (fresh != saved) apply(fresh, "network", started) }
                .onFailure { e ->
                    if (saved == null) _state.value = FolderUiState.Error(e.localizedMessage ?: "Couldn't open this folder")
                    else TestLog.mark("offline", "title" to NameCleaner.displayTitle(title))
                }
        }
    }

    private fun apply(content: FolderContent, source: String, started: Long) {
        val ms = System.currentTimeMillis() - started
        when (content) {
            is FolderContent.Grid -> {
                _state.value = FolderUiState.Grid(content.items)
                TestLog.mark("grid", "title" to NameCleaner.displayTitle(title), "items" to content.items.size, "source" to source, "ms" to ms)
            }
            is FolderContent.Title -> {
                val previous = _state.value as? FolderUiState.Details
                // Keep the season the user is on; otherwise start on the last watched episode's season.
                val seasonIndex = previous?.seasonIndex?.takeIf { previous.content.seasons == content.seasons } ?: run {
                    val last = container.library.lastWatchedUnder(DirectoryScraper.folderUrl(url))
                    if (last != null) content.seasons.indexOfFirst { last.url.startsWith(DirectoryScraper.folderUrl(it.url)) }.coerceAtLeast(0) else 0
                }
                _state.value = FolderUiState.Details(
                    content, seasonIndex,
                    episodes = if (content.seasons.isEmpty()) content.files else previous?.episodes.orEmpty(),
                    related = previous?.related.orEmpty(),
                )
                TestLog.mark(
                    "details", "title" to content.item.displayTitle, "series" to content.isSeries,
                    "seasons" to content.seasons.size, "files" to content.files.size,
                    "size" to content.files.firstOrNull()?.sizeLabel?.ifBlank { "-" }, "source" to source, "ms" to ms,
                )
                if (content.seasons.isNotEmpty() && (previous == null || previous.content.seasons != content.seasons)) {
                    selectSeason(seasonIndex)
                }
                if (previous == null) loadRelated()
            }
        }
    }

    fun selectSeason(index: Int) {
        val current = _state.value as? FolderUiState.Details ?: return
        val season = current.content.seasons.getOrNull(index) ?: return
        seasonJob?.cancel()
        _state.update { (it as? FolderUiState.Details)?.copy(seasonIndex = index, episodesLoading = true) ?: it }
        seasonJob = viewModelScope.launch {
            fun show(eps: List<com.shaonirfan.samonline.tv.data.model.Episode>, source: String) {
                _state.update { (it as? FolderUiState.Details)?.copy(episodes = eps, episodesLoading = false) ?: it }
                TestLog.mark("episodes", "season" to season.name, "count" to eps.size, "first" to eps.firstOrNull()?.title,
                    "size" to eps.firstOrNull()?.sizeLabel?.ifBlank { "-" }, "source" to source)
            }
            val saved = container.catalog.episodes(season, cacheOnly = true).getOrNull()
            if (saved != null) show(saved, "cache")
            val fresh = container.catalog.episodes(season).getOrNull()
            when {
                fresh != null && fresh != saved -> show(fresh, "network")
                fresh == null && saved == null -> show(emptyList(), "none")
            }
        }
    }

    private fun loadRelated() {
        viewModelScope.launch {
            val related = container.catalog.related(url)
            _state.update { (it as? FolderUiState.Details)?.copy(related = related) ?: it }
        }
    }

    fun toggleMyList(): Boolean {
        val details = _state.value as? FolderUiState.Details
        val item = details?.content?.item
        return container.library.toggle(
            SavedTitle(
                url = DirectoryScraper.folderUrl(url),
                title = item?.title ?: title,
                poster = item?.poster ?: posterHint,
                subtitle = item?.subtitle.orEmpty(),
                addedAt = System.currentTimeMillis(),
            )
        )
    }

    /** Resume point for the Play button: last watched episode under this title. */
    fun lastWatched(): WatchProgress? = container.library.lastWatchedUnder(DirectoryScraper.folderUrl(url))

    suspend fun playPlan(): Result<PlaybackPlan> {
        val details = _state.value as? FolderUiState.Details
            ?: return Result.failure(IllegalStateException("Not ready"))
        return container.playback.resolve(details.content.item)
    }

    fun planForEpisode(index: Int): PlaybackPlan? {
        val details = _state.value as? FolderUiState.Details ?: return null
        val queue = container.playback.toQueue(details.episodes, details.content.item)
        val episode = details.episodes.getOrNull(index) ?: return null
        val saved = container.library.progressFor(episode.url)?.takeIf { it.isInProgress }?.positionMs
        return PlaybackPlan(queue, index, saved)
    }

    fun download(episode: Episode): EnqueueResult = container.downloads.enqueue(episode.url, episode.url.substringAfterLast('/'))

    val downloadsEnabled: Boolean get() = container.settings.settings.value.downloadsEnabled
}
