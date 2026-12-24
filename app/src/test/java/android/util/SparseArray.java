package android.util;

import java.util.Map;
import java.util.TreeMap;

/** A working stand-in for JVM tests: android.jar only has empty stubs and the MKV extractor needs a real one. */
public class SparseArray<E> implements Cloneable {
    private final TreeMap<Integer, E> map = new TreeMap<>();
    public SparseArray() {}
    public SparseArray(int capacity) {}
    public E get(int key) { return map.get(key); }
    public E get(int key, E fallback) { E v = map.get(key); return v == null ? fallback : v; }
    public void put(int key, E value) { map.put(key, value); }
    public void append(int key, E value) { map.put(key, value); }
    public void remove(int key) { map.remove(key); }
    public void delete(int key) { map.remove(key); }
    public void clear() { map.clear(); }
    public int size() { return map.size(); }
    public int indexOfKey(int key) { return map.containsKey(key) ? map.headMap(key).size() : -1; }
    private Map.Entry<Integer, E> at(int i) { for (Map.Entry<Integer, E> e : map.entrySet()) if (i-- == 0) return e; throw new ArrayIndexOutOfBoundsException(); }
    public int keyAt(int i) { return at(i).getKey(); }
    public E valueAt(int i) { return at(i).getValue(); }
}
