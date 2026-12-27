<script lang="ts">
  import TopChrome from "../TopChrome.svelte";
  let {
    splitting,
    onSelect,
    oncancelSplit,
  }: {
    splitting?: boolean;
    onSelect?: (id: string) => void;
    oncancelSplit?: () => void;
  } = $props();
</script>

<TopChrome {splitting} {onSelect} {oncancelSplit}>
  {#snippet footer()}{/snippet}
</TopChrome>
