<template>
  <q-btn dense flat round icon="menu" @click="$emit('toggle')" />

  <q-toolbar-title style="overflow: unset" class="text-bold">
    <q-avatar>
      <img src="/logo-white.svg">
    </q-avatar>
    R2-Explorer
  </q-toolbar-title>
  <q-space />
  <q-btn-dropdown v-if="mainStore.auth?.type === '1017k'" flat dense icon="account_circle" :label="mainStore.auth.username">
    <q-list>
      <q-item v-if="mainStore.auth.role">
        <q-item-section>
          <q-item-label>{{ mainStore.auth.role === 'admin' ? 'Administrator' : 'User' }}</q-item-label>
          <q-item-label caption>{{ mainStore.auth.permissions?.join(', ') || 'No permissions' }}</q-item-label>
        </q-item-section>
      </q-item>
      <q-item clickable tag="a" href="/auth/account">
        <q-item-section>Manage account</q-item-section>
      </q-item>
      <q-item clickable @click="logout">
        <q-item-section>Sign out</q-item-section>
      </q-item>
    </q-list>
  </q-btn-dropdown>
  <div v-if="mainStore.buckets.length > 1">
    <bucket-picker/>
  </div>
</template>

<script>
import { passportCsrf } from "boot/axios";
import BucketPicker from "components/main/BucketPicker.vue";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "TopBar",
	emits: ["toggle"],
	components: { BucketPicker },
	methods: {
		async logout() {
			try {
				const response = await fetch("/auth/logout", {
					method: "POST",
					headers: { "X-CSRF-Token": await passportCsrf() },
				});
				if (!response.ok) throw new Error("Sign out failed");
				window.location.assign("/signed-out");
			} catch {
				this.$q.notify({ type: "negative", message: "Sign out failed" });
			}
		},
	},
	setup() {
		const mainStore = useMainStore();
		return { mainStore };
	},
});
</script>
