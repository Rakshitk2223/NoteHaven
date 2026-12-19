import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ChefHat, Plus, Pencil, Trash2, Star, Clock, Users, Download, Search, ImageIcon,
  ExternalLink, Folder, FolderCog, Soup, Check, Utensils, Mic,
} from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  ListToolbar, Pill, ListSkeleton, NoMatches, LoadError, PictureGrid, PictureCard, CornerToggle, RowMenu,
} from '@/components/ListPage';
import { useRememberedState, oneOf } from '@/hooks/use-remembered-state';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { useDeleteWithUndo } from '@/hooks/use-delete-with-undo';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import {
  fetchRecipes, createRecipe, updateRecipe, deleteRecipe, restoreRecipe, setRecipeFields,
  fetchRecipeFolders, createRecipeFolder, deleteRecipeFolder,
  searchMeals, mealsByArea, MEALDB_AREAS, importMeal, suggestRecipeImage,
  emptyDraft, recipeToDraft, totalMinutes, toSteps,
  DIFFICULTY_META, DIFFICULTY_ORDER,
  type Recipe, type RecipeFolder, type RecipeDraft, type Difficulty, type MealHit,
} from '@/lib/recipes';
import { matchPantry, comparePantryMatches, type PantryMatch } from '@/lib/pantry-match';
import { PantryPanel } from '@/components/recipes/PantryPanel';
import { DictateParse } from '@/components/recipes/DictateParse';
import type { ParsedRecipe } from '@/lib/recipe-parse';
import { quoted } from '@/components/confirm-copy';
import { withScheme } from '@/lib/url';

type FolderFilter = 'all' | 'favorites' | 'uncategorized' | number;

const RECIPES_KEY = ['recipes', 'list'];
const FOLDERS_KEY = ['recipes', 'folders'];
const PANTRY_KEY = 'recipesPantry';

const fmtTime = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60 ? `${mins % 60}m` : ''}`.trim() : `${mins}m`);
const difficultyOf = (r: Recipe) => DIFFICULTY_META[(r.difficulty as Difficulty) || 'easy'];

/** Ingredient checklist shared by the detail sheet and cook mode: 44 px rows, a real checkbox role. */
function IngredientList({ items, checked, onToggle }: { items: string[]; checked: Set<number>; onToggle: (i: number) => void }) {
  return (
    <ul className="space-y-1">
      {items.map((ing, i) => (
        <li key={i}>
          <button
            type="button"
            role="checkbox"
            aria-checked={checked.has(i)}
            onClick={() => onToggle(i)}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-sm px-2 text-left text-sm transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className={cn('grid h-[20px] w-[20px] shrink-0 place-items-center rounded-[4px] border', checked.has(i) ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong')}>
              {checked.has(i) && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
            </span>
            <span className={cn(checked.has(i) && 'text-muted-foreground line-through')}>{ing}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Steps({ steps, large }: { steps: string[]; large?: boolean }) {
  return (
    <ol className={large ? 'space-y-4' : 'space-y-3'}>
      {steps.map((step, i) => (
        <li key={i} className="flex gap-3">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-secondary text-caption tabular-nums text-foreground">{i + 1}</span>
          <span className={cn('leading-relaxed', large ? 'text-base' : 'text-sm')}>{step}</span>
        </li>
      ))}
    </ol>
  );
}

const Recipes = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const {
    data: recipes, setData: setRecipes, isPending: loading, isError, refetch,
  } = useListQuery<Recipe>(RECIPES_KEY, fetchRecipes);
  const { data: folders, setData: setFolders, isSuccess: foldersLoaded } = useListQuery<RecipeFolder>(FOLDERS_KEY, () => fetchRecipeFolders().catch(() => []));

  const [search, setSearch] = useState('');
  // Remembered per page (localStorage listView:recipes:*); stale folders and categories reset below.
  const [folderFilter, setFolderFilter] = useRememberedState<FolderFilter>('listView:recipes:folder', 'all',
    (v): v is FolderFilter => v === 'all' || v === 'favorites' || v === 'uncategorized' || (typeof v === 'number' && Number.isInteger(v)));
  const [catFilter, setCatFilter] = useRememberedState<string>('listView:recipes:category', 'all', (v): v is string => typeof v === 'string');

  // add / edit
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [draft, setDraft] = useState<RecipeDraft>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [fetchingImg, setFetchingImg] = useState(false);
  const [dictateOpen, setDictateOpen] = useState(false);

  // import
  const [importOpen, setImportOpen] = useState(false);
  const [importQuery, setImportQuery] = useState('');
  const [importResults, setImportResults] = useState<MealHit[]>([]);
  const [importing, setImporting] = useState(false);
  const [browsed, setBrowsed] = useState(false);
  // TheMealDB unreachable (offline, timeout): say so instead of "Nothing found".
  const [importUnreachable, setImportUnreachable] = useState(false);

  // "What can I make?"
  const [pantryOpen, setPantryOpen] = useState(false);
  const [pantry, setPantry] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(PANTRY_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
    } catch { return []; }
  });

  // detail + cook + delete + folders
  const [detailId, setDetailId] = useState<number | null>(null);
  const isPhone = useIsMobile();
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [cookMode, setCookMode] = useState(false);
  const [newFolder, setNewFolder] = useState('');
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folderToDelete, setFolderToDelete] = useState<number | null>(null);

  useEffect(() => {
    try { localStorage.setItem(PANTRY_KEY, JSON.stringify(pantry)); } catch { /* ignore */ }
  }, [pantry]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    recipes.forEach((r) => { if (r.category) s.add(r.category); });
    return [...s].sort();
  }, [recipes]);

  // A remembered folder that was deleted, or a category no recipe has any more, falls back to All.
  useEffect(() => {
    if (foldersLoaded && typeof folderFilter === 'number' && !folders.some((f) => f.id === folderFilter)) setFolderFilter('all');
  }, [foldersLoaded, folderFilter, folders, setFolderFilter]);
  useEffect(() => {
    if (!loading && catFilter !== 'all' && !categories.includes(catFilter)) setCatFilter('all');
  }, [loading, catFilter, categories, setCatFilter]);

  const folderCount = (id: number) => recipes.filter((r) => r.folder_id === id).length;
  const favCount = recipes.filter((r) => r.is_favorite).length;
  const uncategorizedCount = recipes.filter((r) => r.folder_id == null).length;

  const pantryActive = pantryOpen && pantry.length > 0;

  const pantryMatches = useMemo(() => {
    if (!pantryActive) return null;
    const m = new Map<number, PantryMatch>();
    recipes.forEach((r) => m.set(r.id, matchPantry(r.ingredients ?? [], pantry)));
    return m;
  }, [recipes, pantry, pantryActive]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = recipes.filter((r) => {
      if (folderFilter === 'favorites' && !r.is_favorite) return false;
      if (folderFilter === 'uncategorized' && r.folder_id != null) return false;
      if (typeof folderFilter === 'number' && r.folder_id !== folderFilter) return false;
      if (catFilter !== 'all' && r.category !== catFilter) return false;
      if (q) {
        const haystack = [r.title, r.description ?? '', r.cuisine ?? '', r.category ?? '', ...(r.ingredients ?? [])]
          .join('\n')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    if (pantryActive && pantryMatches) {
      list = list
        .filter((r) => (pantryMatches.get(r.id)?.have ?? 0) > 0)
        .sort((a, b) => comparePantryMatches(pantryMatches.get(a.id)!, pantryMatches.get(b.id)!));
    }
    return list;
  }, [recipes, search, folderFilter, catFilter, pantryActive, pantryMatches]);

  const detail = detailId != null ? recipes.find((r) => r.id === detailId) ?? null : null;
  const toggleChecked = (i: number) => setChecked((prev) => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  const clearFilters = () => { setSearch(''); setFolderFilter('all'); setCatFilter('all'); };

  const openAdd = () => { setEditing(null); setDraft(emptyDraft()); setDictateOpen(false); setDialogOpen(true); };
  const openEdit = (r: Recipe) => { setEditing(r); setDraft(recipeToDraft(r)); setDictateOpen(false); setDialogOpen(true); };
  const openDetail = (r: Recipe) => { setDetailId(r.id); setChecked(new Set()); setCookMode(false); };
  const openImport = () => { setImportOpen(true); setImportQuery(''); setImportResults([]); setBrowsed(false); setImportUnreachable(false); };

  const failed = (what: string) =>
    toast({ title: `Couldn't ${what}`, description: 'Check your connection and try again.', variant: 'destructive' });

  const autoImage = async () => {
    if (!draft.title.trim()) { toast({ title: 'Add a title first', description: 'The photo is found from the title.' }); return; }
    setFetchingImg(true);
    try {
      const url = await suggestRecipeImage(draft.title);
      if (url) setDraft((d) => ({ ...d, image_url: url }));
      else toast({ title: 'No photo found', description: 'Paste a photo URL instead.', variant: 'destructive' });
    } finally { setFetchingImg(false); }
  };

  const applyParsed = (p: ParsedRecipe) => {
    const found =
      p.title != null || p.ingredients.length > 0 || p.steps.length > 0 ||
      p.servings != null || p.prep_minutes != null || p.cook_minutes != null;
    if (!found) {
      toast({ title: 'Nothing recognised', description: 'Try "… Ingredients: … Steps: …".', variant: 'destructive' });
      return;
    }
    setDraft((d) => ({
      ...d,
      title: p.title ?? d.title,
      ingredients: p.ingredients.length > 0 ? p.ingredients : d.ingredients,
      instructions: p.steps.length > 0 ? p.steps.join('\n') : d.instructions,
      servings: p.servings != null ? String(p.servings) : d.servings,
      prep_minutes: p.prep_minutes != null ? String(p.prep_minutes) : d.prep_minutes,
      cook_minutes: p.cook_minutes != null ? String(p.cook_minutes) : d.cook_minutes,
    }));
    const parts: string[] = [];
    if (p.ingredients.length > 0) parts.push(`${p.ingredients.length} ingredient${p.ingredients.length === 1 ? '' : 's'}`);
    if (p.steps.length > 0) parts.push(`${p.steps.length} step${p.steps.length === 1 ? '' : 's'}`);
    if (p.servings != null) parts.push(`serves ${p.servings}`);
    if (p.prep_minutes != null) parts.push(`prep ${p.prep_minutes}m`);
    if (p.cook_minutes != null) parts.push(`cook ${p.cook_minutes}m`);
    toast({
      title: parts.length > 0 ? `Filled in ${parts.join(', ')}` : `Filled in "${p.title}"`,
      description: 'Check the fields, then save.',
    });
  };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!draft.title.trim() || saving) return;
    setSaving(true);
    try {
      if (editing) {
        const u = await updateRecipe(editing.id, draft);
        setRecipes((p) => p.map((r) => (r.id === u.id ? u : r)));
      } else {
        const c = await createRecipe(draft);
        setRecipes((p) => [c, ...p]);
      }
      setDialogOpen(false);
    } catch (err) {
      console.error('Recipe save failed:', err);
      toast({ title: "Couldn't save", description: 'Check your connection and try again.', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const runImportSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!importQuery.trim()) return;
    setImporting(true);
    setBrowsed(true);
    setImportUnreachable(false);
    try { setImportResults(await searchMeals(importQuery)); }
    catch { setImportResults([]); setImportUnreachable(true); }
    finally { setImporting(false); }
  };

  const browseArea = async (area: string) => {
    setImporting(true);
    setImportQuery('');
    setBrowsed(true);
    setImportUnreachable(false);
    try { setImportResults(await mealsByArea(area)); }
    catch { setImportResults([]); setImportUnreachable(true); }
    finally { setImporting(false); }
  };

  const pickImport = async (hit: MealHit) => {
    setImporting(true);
    try {
      const d = await importMeal(hit.id);
      if (d) {
        setImportOpen(false);
        setEditing(null);
        setDraft(d);
        setDialogOpen(true);
      } else {
        failed('import the recipe');
      }
    } finally { setImporting(false); }
  };

  const toggleFav = async (r: Recipe) => {
    const next = !r.is_favorite;
    try {
      await optimistic<Recipe>(qc, RECIPES_KEY,
        (rows) => rows.map((x) => (x.id === r.id ? { ...x, is_favorite: next } : x)),
        () => setRecipeFields(r.id, { is_favorite: next }));
    } catch { failed('update the favourite'); }
  };

  const moveToFolder = async (r: Recipe, folder_id: number | null) => {
    try {
      await optimistic<Recipe>(qc, RECIPES_KEY,
        (rows) => rows.map((x) => (x.id === r.id ? { ...x, folder_id } : x)),
        () => setRecipeFields(r.id, { folder_id }));
    } catch { failed('move the recipe'); }
  };

  const deleteRecipeWithUndo = useDeleteWithUndo<Recipe>(RECIPES_KEY, { remove: (r) => deleteRecipe(r.id), restore: restoreRecipe, deleted: 'Recipe deleted' });

  const addFolder = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newFolder.trim()) return;
    try {
      const f = await createRecipeFolder(newFolder);
      setFolders((p) => [...p, f].sort((a, b) => a.name.localeCompare(b.name)));
      setNewFolder('');
    } catch { failed('add the folder'); }
  };

  // A folder that holds recipes asks first; an empty one goes straight away.
  const askRemoveFolder = (id: number) => {
    if (folderCount(id) > 0) setFolderToDelete(id);
    else void removeFolder(id);
  };

  const removeFolder = async (id: number) => {
    try {
      await deleteRecipeFolder(id);
      setFolders((p) => p.filter((f) => f.id !== id));
      setRecipes((p) => p.map((r) => (r.folder_id === id ? { ...r, folder_id: null } : r)));
      if (folderFilter === id) setFolderFilter('all');
    } catch { failed('delete the folder'); }
  };

  const cookbookEmpty = !loading && !isError && recipes.length === 0;
  const detailSteps = detail ? toSteps(detail.instructions) : [];

  return (
    <PageShell
      title="Recipes"
      icon={ChefHat}
      subtitle={recipes.length > 0 ? `${recipes.length} ${recipes.length === 1 ? 'recipe' : 'recipes'}` : undefined}
      hideSearch
      // An empty cookbook's empty state carries Import and Add; the header stays clear.
      actions={cookbookEmpty || isError ? undefined : (
        <>
          <Button variant="outline" onClick={openImport}><Download className="h-4 w-4" aria-hidden />Import</Button>
          <Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add recipe</Button>
        </>
      )}
      mobileActions={cookbookEmpty || isError ? undefined : (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={openImport} aria-label="Import a recipe"><Download className="h-5 w-5" aria-hidden /></Button>
          <Button size="icon" onClick={openAdd} aria-label="Add recipe"><Plus className="h-5 w-5" aria-hidden /></Button>
        </div>
      )}
    >
      <div className="space-y-6">
        {recipes.length > 0 && (
          <ListToolbar
            search={search}
            onSearch={setSearch}
            searchLabel="Search recipes and ingredients"
            pillsLabel="Filter by folder"
            pills={(
              <>
                <Pill active={folderFilter === 'all'} onClick={() => setFolderFilter('all')} count={recipes.length}>All</Pill>
                <Pill active={folderFilter === 'favorites'} onClick={() => setFolderFilter('favorites')} count={favCount} icon={Star}>Favourites</Pill>
                {folders.map((f) => (
                  <Pill key={f.id} active={folderFilter === f.id} onClick={() => setFolderFilter(f.id)} count={folderCount(f.id)} icon={Folder}>{f.name}</Pill>
                ))}
                {folders.length > 0 && (
                  <Pill active={folderFilter === 'uncategorized'} onClick={() => setFolderFilter('uncategorized')} count={uncategorizedCount}>No folder</Pill>
                )}
                <Button variant="ghost" className="shrink-0 md:h-[32px]" onClick={() => setFoldersOpen(true)}>
                  <FolderCog className="h-4 w-4" aria-hidden />Folders
                </Button>
              </>
            )}
            trailing={(
              <>
                {categories.length > 0 && (
                  <Select value={catFilter} onValueChange={setCatFilter}>
                    <SelectTrigger className="min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label="Category"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All categories</SelectItem>
                      {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                {/* A toggle, so it looks like one: a pill with the pressed style, not an outline action. */}
                <Pill active={pantryOpen} onClick={() => setPantryOpen((o) => !o)} icon={Utensils}>What can I make?</Pill>
              </>
            )}
          />
        )}

        {pantryOpen && recipes.length > 0 && (
          <PantryPanel chips={pantry} onChange={setPantry} matchCount={pantryActive ? filtered.length : undefined} />
        )}

        {loading ? (
          <ListSkeleton variant="cards" count={8} />
        ) : isError ? (
          <LoadError what="your recipes" onRetry={() => void refetch()} />
        ) : recipes.length === 0 ? (
          <EmptyState
            icon={ChefHat}
            title="No recipes yet"
            description="Import one from TheMealDB or write your own. Each gets a photo, a checklist and a cook mode."
            action={(
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={openImport}><Download className="h-4 w-4" aria-hidden />Import a recipe</Button>
                <Button variant="outline" onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Write your own</Button>
              </div>
            )}
          />
        ) : filtered.length === 0 ? (
          pantryActive
            // The pantry panel's own Clear sits right above; no second one here.
            ? <NoMatches noun="recipes">No recipes use those ingredients. Add a few more, or clear them above.</NoMatches>
            : <NoMatches noun="recipes" onClear={clearFilters} />
        ) : (
          <PictureGrid>
            {filtered.map((r) => {
              const total = totalMinutes(r);
              const diff = difficultyOf(r);
              const match = pantryMatches?.get(r.id);
              return (
                <PictureCard
                  key={r.id}
                  image={r.image_url}
                  fallbackIcon={Soup}
                  title={r.title}
                  onOpen={() => openDetail(r)}
                  corner={(
                    <CornerToggle
                      pressed={!!r.is_favorite}
                      onClick={() => toggleFav(r)}
                      label={r.is_favorite ? `Remove “${r.title}” from favourites` : `Add “${r.title}” to favourites`}
                    >
                      <Star className={cn('h-4 w-4', r.is_favorite ? 'fill-warning text-warning' : 'text-muted-foreground')} aria-hidden />
                    </CornerToggle>
                  )}
                  menu={(
                    <RowMenu
                      name={r.title}
                      actions={[
                        { label: 'Edit', icon: Pencil, onSelect: () => openEdit(r) },
                        { label: 'Delete', icon: Trash2, onSelect: () => void deleteRecipeWithUndo(r), destructive: true },
                      ]}
                    />
                  )}
                >
                  <p className="truncate text-caption text-muted-foreground">
                    {[total > 0 ? fmtTime(total) : null, diff.label, r.cuisine || r.category].filter(Boolean).join(' · ')}
                  </p>
                  {match && match.total > 0 && (
                    <p className={cn('line-clamp-2 text-caption', match.have === match.total ? 'text-success' : 'text-muted-foreground')}>
                      You have {match.have} of {match.total}
                      {match.missing.length > 0 && ` · need ${match.missing.slice(0, 2).join(', ')}${match.missing.length > 2 ? ` +${match.missing.length - 2}` : ''}`}
                    </p>
                  )}
                </PictureCard>
              );
            })}
          </PictureGrid>
        )}
      </div>

      {/* Detail */}
      <Sheet open={detailId !== null && !cookMode} onOpenChange={(o) => { if (!o) setDetailId(null); }}>
        {/* A bottom sheet on the phone, in thumb reach; a side panel from md. */}
        <SheetContent
          side={isPhone ? 'bottom' : 'right'}
          className={isPhone ? 'max-h-[85dvh] rounded-t-lg' : 'w-full overflow-y-auto sm:max-w-lg'}
        >
          {detail && (
            <>
              <SheetHeader className="text-left">
                <SheetTitle className="pr-8">{detail.title}</SheetTitle>
                <SheetDescription>
                  {[detail.cuisine, detail.category, difficultyOf(detail).label].filter(Boolean).join(' · ')}
                </SheetDescription>
              </SheetHeader>

              <div className="mt-4 space-y-6">
                {detail.image_url && (
                  <div className="h-44 overflow-hidden rounded-md border border-border bg-secondary">
                    <img src={detail.image_url} alt="" className="h-full w-full object-cover" />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
                  {totalMinutes(detail) > 0 && <span className="flex items-center gap-2"><Clock className="h-4 w-4" aria-hidden />{fmtTime(totalMinutes(detail))}</span>}
                  {detail.servings ? <span className="flex items-center gap-2"><Users className="h-4 w-4" aria-hidden />Serves {detail.servings}</span> : null}
                  <Button variant="ghost" size="sm" className="-ml-2" aria-pressed={!!detail.is_favorite} onClick={() => toggleFav(detail)}>
                    <Star className={cn('h-4 w-4', detail.is_favorite ? 'fill-warning text-warning' : '')} aria-hidden />
                    {detail.is_favorite ? 'Favourite' : 'Add to favourites'}
                  </Button>
                </div>

                {detail.description && <p className="text-sm text-muted-foreground">{detail.description}</p>}

                <div className="flex items-center gap-3">
                  <Label htmlFor="recipe-folder" className="shrink-0">Folder</Label>
                  <Select value={detail.folder_id != null ? String(detail.folder_id) : '__none__'} onValueChange={(v) => moveToFolder(detail, v === '__none__' ? null : Number(v))}>
                    <SelectTrigger id="recipe-folder" className="w-48"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">No folder</SelectItem>
                      {folders.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                {detail.ingredients.length > 0 && (
                  <section aria-labelledby="recipe-ingredients">
                    <h3 id="recipe-ingredients" className="mb-2 text-label text-muted-foreground">Ingredients</h3>
                    <IngredientList items={detail.ingredients} checked={checked} onToggle={toggleChecked} />
                  </section>
                )}

                {detailSteps.length > 0 && (
                  <section aria-labelledby="recipe-steps">
                    <h3 id="recipe-steps" className="mb-2 text-label text-muted-foreground">Steps</h3>
                    <Steps steps={detailSteps} />
                  </section>
                )}

                {detail.source_url && (
                  <a href={withScheme(detail.source_url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm text-primary hover:underline">
                    <ExternalLink className="h-4 w-4" aria-hidden /> Original recipe
                  </a>
                )}

                {/* Pinned to the sheet's bottom: Cook mode sat below the fold of a long recipe. */}
                <div className="sticky -bottom-4 -mx-4 flex flex-wrap gap-2 border-t border-border bg-background px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-4 sm:-bottom-6 sm:-mx-6 sm:px-6">
                  {detailSteps.length > 0 && (
                    <Button onClick={() => setCookMode(true)}><Utensils className="h-4 w-4" aria-hidden />Cook mode</Button>
                  )}
                  <Button variant="outline" onClick={() => openEdit(detail)}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>
                  <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => { setDetailId(null); void deleteRecipeWithUndo(detail); }}>
                    <Trash2 className="h-4 w-4" aria-hidden />Delete
                  </Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Cook mode */}
      <Dialog open={cookMode && detail !== null} onOpenChange={(o) => setCookMode(o)}>
        <DialogContent className="sm:max-w-2xl">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>{detail.title}</DialogTitle>
                <DialogDescription>Tick ingredients as you prep, then follow the steps.</DialogDescription>
              </DialogHeader>
              <div className="grid max-h-[70vh] gap-6 overflow-y-auto sm:grid-cols-[1fr_1.4fr]">
                <section aria-labelledby="cook-ingredients">
                  <h3 id="cook-ingredients" className="mb-2 text-label text-muted-foreground">Ingredients</h3>
                  <IngredientList items={detail.ingredients} checked={checked} onToggle={toggleChecked} />
                </section>
                <section aria-labelledby="cook-steps">
                  <h3 id="cook-steps" className="mb-2 text-label text-muted-foreground">Steps</h3>
                  <Steps steps={detailSteps} large />
                </section>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Import */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import a recipe</DialogTitle>
            <DialogDescription>Search TheMealDB, pick one, then check the form and save.</DialogDescription>
          </DialogHeader>
          <form onSubmit={runImportSearch} className="flex gap-2">
            <Input autoFocus aria-label="Search TheMealDB" placeholder="Pasta, chicken, pancakes" value={importQuery}
              onChange={(e) => setImportQuery(e.target.value)} />
            <Button type="submit" size="icon" variant="outline" disabled={importing || !importQuery.trim()} aria-label="Search">
              <Search className="h-4 w-4" aria-hidden />
            </Button>
          </form>
          <div className="space-y-2">
            <p id="import-cuisines" className="text-caption text-muted-foreground">Or browse a cuisine</p>
            <div role="group" aria-labelledby="import-cuisines" className="-mx-6 flex gap-2 overflow-x-auto px-6 sm:mx-0 sm:flex-wrap sm:px-0">
              {MEALDB_AREAS.map((a) => (
                <Pill key={a} active={false} onClick={() => browseArea(a)}>{a}</Pill>
              ))}
            </div>
          </div>
          <div className="max-h-[50vh] space-y-2 overflow-y-auto" aria-live="polite">
            {importing && importResults.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Searching…</p>}
            {!importing && importUnreachable && (
              <p className="py-6 text-center text-sm text-muted-foreground">Couldn't reach TheMealDB. Check your connection and try again.</p>
            )}
            {!importing && browsed && !importUnreachable && importResults.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nothing found. TheMealDB's free set is small: try a cuisine above, one ingredient like "chicken", or write your own.
              </p>
            )}
            {importResults.map((hit) => (
              <button key={hit.id} type="button" onClick={() => pickImport(hit)} disabled={importing}
                className="flex w-full items-center gap-3 rounded-md border border-border p-2 text-left transition-colors hover:border-border-strong hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                <img src={hit.thumb} alt="" className="h-14 w-14 shrink-0 rounded-sm object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{hit.title}</span>
                  <span className="block truncate text-caption text-muted-foreground">{[hit.area, hit.category].filter(Boolean).join(' · ')}</span>
                </span>
                <Download className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Add / edit */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editing ? 'Edit recipe' : 'Add recipe'}</DialogTitle>
              <DialogDescription>Ingredients and steps go one per line.</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Button type="button" variant="outline" size="sm" aria-expanded={dictateOpen} onClick={() => setDictateOpen((o) => !o)}>
                <Mic className="h-4 w-4" aria-hidden />Dictate or paste
              </Button>
              {dictateOpen && <DictateParse onApply={applyParsed} />}
            </div>

            <div className="relative h-36 overflow-hidden rounded-md border border-border bg-secondary">
              {draft.image_url ? <img src={draft.image_url} alt="" className="h-full w-full object-cover" /> : (
                <div className="grid h-full w-full place-items-center text-muted-foreground"><Soup className="h-8 w-8" aria-hidden /></div>
              )}
              <Button type="button" size="sm" variant="outline" className="absolute bottom-2 right-2 bg-background/70 backdrop-blur" onClick={autoImage} disabled={fetchingImg}>
                <ImageIcon className="h-4 w-4" aria-hidden />{fetchingImg ? 'Finding…' : 'Find a photo'}
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rc-title">Title</Label>
              <Input id="rc-title" autoFocus={!editing} placeholder="Lemon garlic pasta" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label htmlFor="rc-cuisine">Cuisine</Label><Input id="rc-cuisine" placeholder="Italian" value={draft.cuisine} onChange={(e) => setDraft((d) => ({ ...d, cuisine: e.target.value }))} /></div>
              <div className="space-y-2"><Label htmlFor="rc-category">Category</Label><Input id="rc-category" placeholder="Main" value={draft.category} onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))} /></div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2"><Label htmlFor="rc-prep">Prep (min)</Label><Input id="rc-prep" inputMode="numeric" className="tabular-nums" value={draft.prep_minutes} onChange={(e) => setDraft((d) => ({ ...d, prep_minutes: e.target.value.replace(/\D/g, '') }))} /></div>
              <div className="space-y-2"><Label htmlFor="rc-cook">Cook (min)</Label><Input id="rc-cook" inputMode="numeric" className="tabular-nums" value={draft.cook_minutes} onChange={(e) => setDraft((d) => ({ ...d, cook_minutes: e.target.value.replace(/\D/g, '') }))} /></div>
              <div className="space-y-2"><Label htmlFor="rc-serves">Serves</Label><Input id="rc-serves" inputMode="numeric" className="tabular-nums" value={draft.servings} onChange={(e) => setDraft((d) => ({ ...d, servings: e.target.value.replace(/\D/g, '') }))} /></div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rc-difficulty">Difficulty</Label>
                <Select value={draft.difficulty} onValueChange={(v) => setDraft((d) => ({ ...d, difficulty: v as Difficulty }))}>
                  <SelectTrigger id="rc-difficulty"><SelectValue /></SelectTrigger>
                  <SelectContent>{DIFFICULTY_ORDER.map((d) => <SelectItem key={d} value={d}>{DIFFICULTY_META[d].label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="rc-folder">Folder</Label>
                <Select value={draft.folder_id != null ? String(draft.folder_id) : '__none__'} onValueChange={(v) => setDraft((d) => ({ ...d, folder_id: v === '__none__' ? null : Number(v) }))}>
                  <SelectTrigger id="rc-folder"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No folder</SelectItem>
                    {folders.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rc-ingredients">Ingredients <span className="text-muted-foreground">(one per line)</span></Label>
              <Textarea id="rc-ingredients" rows={5} placeholder={'200g spaghetti\n2 cloves garlic\n1 lemon'} value={draft.ingredients.join('\n')} onChange={(e) => setDraft((d) => ({ ...d, ingredients: e.target.value.split('\n') }))} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="rc-steps">Steps <span className="text-muted-foreground">(one per line)</span></Label>
              <Textarea id="rc-steps" rows={6} placeholder={'Boil the pasta.\nSauté the garlic.\nToss together.'} value={draft.instructions} onChange={(e) => setDraft((d) => ({ ...d, instructions: e.target.value }))} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="rc-source">Source link <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="rc-source" inputMode="url" placeholder="https://…" value={draft.source_url} onChange={(e) => setDraft((d) => ({ ...d, source_url: e.target.value }))} />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !draft.title.trim()}>{saving ? 'Saving…' : editing ? 'Save' : 'Add recipe'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Folders */}
      <Dialog open={foldersOpen} onOpenChange={setFoldersOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Folders</DialogTitle>
            <DialogDescription>Group recipes, like Weeknight or Desserts. Deleting a folder keeps its recipes.</DialogDescription>
          </DialogHeader>
          {folders.length === 0 ? (
            <p className="text-sm text-muted-foreground">No folders yet.</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {folders.map((f) => (
                <li key={f.id} className="flex items-center gap-2 pl-3 pr-1">
                  <Folder className="h-4 w-4 text-muted-foreground" aria-hidden />
                  <span className="flex-1 truncate text-sm">{f.name}</span>
                  <span className="text-caption tabular-nums text-muted-foreground">{folderCount(f.id)}</span>
                  <Button type="button" size="icon-sm" variant="ghost" onClick={() => askRemoveFolder(f.id)} aria-label={`Delete folder ${f.name}`} className="text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={addFolder} className="flex gap-2">
            <Input aria-label="New folder name" placeholder="New folder name" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
            <Button type="submit" variant="outline" disabled={!newFolder.trim()}>Add folder</Button>
          </form>
        </DialogContent>
      </Dialog>


      <ConfirmDialog
        open={folderToDelete !== null}
        onOpenChange={(o) => { if (!o) setFolderToDelete(null); }}
        title={`Delete folder ${quoted(folders.find((f) => f.id === folderToDelete)?.name, 'this folder')}?`}
        description={`Its ${folderToDelete !== null ? folderCount(folderToDelete) : 0} recipes are kept, with no folder.`}
        confirmText="Delete folder"
        onConfirm={() => { if (folderToDelete !== null) void removeFolder(folderToDelete); setFolderToDelete(null); }}
      />
    </PageShell>
  );
};

export default Recipes;
