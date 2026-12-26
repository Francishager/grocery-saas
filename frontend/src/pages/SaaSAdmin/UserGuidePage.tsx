import { appNotify, appConfirm } from '@/lib/appFeedback'
import { useState, useEffect, useRef } from 'react'
import { userGuideApi, type UserGuideStep } from '@/lib/api'
import { Plus, Trash2, Upload, X, Image as ImageIcon, ChevronDown, ChevronRight, Pencil, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BUSINESS_TYPES, businessTypeLabel, guideCategoryInfo, TENANT_GUIDE_CATEGORIES, ADMIN_GUIDE_CATEGORIES } from '@/lib/guideCategories'

const CATEGORY_INFO: Record<string, { label: string; icon: string; description: string }> = {
  ...TENANT_GUIDE_CATEGORIES,
  ...ADMIN_GUIDE_CATEGORIES,
}

const CATEGORIES = Object.keys(CATEGORY_INFO)

type GuideAudience = 'tenant' | 'admin'

export default function UserGuidePage() {
  const [steps, setSteps] = useState<UserGuideStep[]>([])
  const [loading, setLoading] = useState(true)
  const [audience, setAudience] = useState<GuideAudience>('tenant')
  const [businessTypeFilter, setBusinessTypeFilter] = useState('')
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null)
  const [showAddModal, setShowAddModal] = useState(false)
  const [addModalCategory, setAddModalCategory] = useState<string>('')
  const [editingStep, setEditingStep] = useState<UserGuideStep | null>(null)
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [pendingUploadId, setPendingUploadId] = useState<string | null>(null)

  useEffect(() => { fetchSteps() }, [audience, businessTypeFilter])

  async function fetchSteps() {
    try {
      setLoading(true)
      const data = await userGuideApi.list({
        audience,
        ...(businessTypeFilter ? { businessType: businessTypeFilter } : {}),
      })
      setSteps(data)
    } catch (err) {
      console.error('Failed to load guide steps:', err)
    } finally {
      setLoading(false)
    }
  }

  const grouped = steps.reduce<Record<string, UserGuideStep[]>>((acc, s) => {
    if (!acc[s.category]) acc[s.category] = []
    acc[s.category].push(s)
    return acc
  }, {})

  const sortedCategories = [...new Set([...CATEGORIES, ...Object.keys(grouped)])]

  function getNextStepNumber(category: string) {
    const existing = grouped[category] || []
    return existing.length > 0 ? Math.max(...existing.map(s => s.stepNumber)) + 1 : 1
  }

  function handleFileSelect(id: string) {
    setPendingUploadId(id)
    fileInputRef.current?.click()
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !pendingUploadId) return

    setUploadingId(pendingUploadId)
    try {
      const result = await userGuideApi.uploadImage(pendingUploadId, file)
      if (result.step) {
        setSteps(prev => prev.map(s => s.id === result.step.id ? result.step : s))
      }
    } catch (err) {
      console.error('Upload failed:', err)
      appNotify('Failed to upload image')
    } finally {
      setUploadingId(null)
      setPendingUploadId(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleDelete(id: string) {
    if (!(await appConfirm('Delete this guide step?'))) return
    try {
      await userGuideApi.delete(id)
      setSteps(prev => prev.filter(s => s.id !== id))
    } catch (err) {
      console.error('Delete failed:', err)
      appNotify('Failed to delete step')
    }
  }

  async function handleDeleteImage(step: UserGuideStep) {
    if (!(await appConfirm('Remove the image from this step?'))) return
    try {
      const result = await userGuideApi.update(step.id, { imageUrl: null, imagePublicId: null })
      setSteps(prev => prev.map(s => s.id === result.step.id ? result.step : s))
    } catch (err) {
      console.error('Remove image failed:', err)
      appNotify('Failed to remove image')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">User Guide Management</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {audience === 'admin'
              ? 'SaaS admin trainee guide — steps for onboarding and supporting clients'
              : 'Step-by-step guides with images for tenant users, scoped by business type'}
          </p>
        </div>
        <button
          onClick={() => { setAddModalCategory(''); setShowAddModal(true) }}
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition"
        >
          <Plus className="h-4 w-4" />
          Add Step
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-gray-200 overflow-hidden">
          {(['tenant', 'admin'] as GuideAudience[]).map(a => (
            <button
              key={a}
              onClick={() => { setAudience(a); setExpandedCategory(null) }}
              className={cn(
                'px-4 py-2 text-sm font-medium transition',
                audience === a ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
              )}
            >
              {a === 'tenant' ? 'Tenant Guide' : 'Admin Trainee Guide'}
            </button>
          ))}
        </div>
        <select
          value={businessTypeFilter}
          onChange={e => setBusinessTypeFilter(e.target.value)}
          className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">All business types</option>
          {BUSINESS_TYPES.map(t => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        {businessTypeFilter && (
          <button
            onClick={() => setBusinessTypeFilter('')}
            className="text-sm text-blue-600 hover:underline"
          >
            Clear filter
          </button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      ) : sortedCategories.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 p-12 text-center">
          <ImageIcon className="mx-auto h-12 w-12 text-gray-400 mb-3" />
          <p className="text-gray-500">No guide steps yet. Click "Add Step" to create one.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {sortedCategories.map(cat => {
            const catSteps = grouped[cat] || []
            const info = CATEGORY_INFO[cat]
            return (
            <div key={cat} className="rounded-lg border border-gray-200 overflow-hidden">
              <button
                onClick={() => setExpandedCategory(expandedCategory === cat ? null : cat)}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-50 transition text-left"
              >
                <div className="flex items-center gap-3">
                  {expandedCategory === cat ? (
                    <ChevronDown className="h-5 w-5 text-gray-400" />
                  ) : (
                    <ChevronRight className="h-5 w-5 text-gray-400" />
                  )}
                  {info && <span className="text-xl">{info.icon}</span>}
                  <div>
                    <span className="font-semibold">{info?.label || cat}</span>
                    {info && <p className="text-xs text-gray-500">{info.description}</p>}
                  </div>
                  <span className="text-xs bg-gray-100 px-2 py-0.5 rounded-full text-gray-600">
                    {catSteps.length} step{catSteps.length !== 1 ? 's' : ''}
                  </span>
                </div>
              </button>

              {expandedCategory === cat && (
                <div className="border-t border-gray-200 divide-y divide-gray-100">
                  {/* Add step button inside expanded section */}
                  <div className="p-3 bg-gray-50/50 border-b border-gray-100">
                    <button
                      onClick={() => { setAddModalCategory(cat); setShowAddModal(true) }}
                      className="flex items-center gap-2 text-sm text-blue-600 hover:text-blue-700 font-medium"
                    >
                      <Plus className="h-4 w-4" />
                      Add step to {info?.label || cat}
                    </button>
                  </div>

                  {catSteps.length === 0 && (
                    <div className="p-6 text-center text-sm text-gray-400">
                      No steps yet. Click "Add step" above to create the first one.
                    </div>
                  )}

                  {catSteps
                    .sort((a, b) => a.stepNumber - b.stepNumber)
                    .map(step => (
                      <div key={step.id} className="flex items-start gap-4 p-4 hover:bg-gray-50/50">
                        {/* Image section */}
                        <div className="flex-shrink-0">
                          {step.imageUrl ? (
                            <div className="relative group">
                              <img
                                src={step.imageUrl}
                                alt={step.title}
                                className="h-20 w-20 rounded-lg object-cover border"
                              />
                              <button
                                onClick={() => handleDeleteImage(step)}
                                className="absolute -top-2 -right-2 p-1 bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition hover:bg-red-600"
                                title="Remove image"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => handleFileSelect(step.id)}
                              disabled={uploadingId === step.id}
                              className="h-20 w-20 border-2 border-dashed border-gray-300 rounded-lg flex flex-col items-center justify-center hover:border-blue-500 hover:bg-blue-50 transition"
                            >
                              {uploadingId === step.id ? (
                                <Loader2 className="h-5 w-5 text-blue-600 animate-spin" />
                              ) : (
                                <>
                                  <Upload className="h-5 w-5 text-gray-400 mb-1" />
                                  <span className="text-[10px] text-gray-500">Upload</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {/* Content section */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className="text-xs font-medium text-blue-600">Step {step.stepNumber}</span>
                            <h4 className="font-medium text-sm text-gray-900">{step.title}</h4>
                            <span className={cn(
                              'text-[10px] px-1.5 py-0.5 rounded-full font-medium',
                              step.businessType
                                ? 'bg-purple-100 text-purple-700'
                                : 'bg-gray-100 text-gray-500'
                            )}>
                              {businessTypeLabel(step.businessType)}
                            </span>
                          </div>
                          <p className="text-sm text-gray-600 line-clamp-2">{step.description}</p>
                          {step.imageUrl && (
                            <button
                              onClick={() => handleFileSelect(step.id)}
                              disabled={uploadingId === step.id}
                              className="mt-2 text-xs text-blue-600 hover:underline flex items-center gap-1"
                            >
                              <Upload className="h-3 w-3" />
                              Replace image
                            </button>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button
                            onClick={() => setEditingStep(step)}
                            className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition"
                            title="Edit step"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => handleDelete(step.id)}
                            className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                            title="Delete step"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
            )
          })}
        </div>
      )}

      {(showAddModal || editingStep) && (
        <StepModal
          step={editingStep}
          categories={audience === 'admin' ? Object.keys(ADMIN_GUIDE_CATEGORIES) : Object.keys(TENANT_GUIDE_CATEGORIES)}
          existingCategories={sortedCategories}
          defaultCategory={addModalCategory}
          defaultAudience={audience}
          defaultStepNumber={addModalCategory ? getNextStepNumber(addModalCategory) : 1}
          onClose={() => { setShowAddModal(false); setEditingStep(null); setAddModalCategory('') }}
          onSaved={(step, isNew) => {
            if (isNew) {
              setSteps(prev => [...prev, step])
            } else {
              setSteps(prev => prev.map(s => s.id === step.id ? step : s))
            }
            setShowAddModal(false)
            setEditingStep(null)
            setAddModalCategory('')
          }}
        />
      )}
    </div>
  )
}

function StepModal({
  step,
  categories,
  existingCategories,
  defaultCategory = '',
  defaultAudience = 'tenant',
  defaultStepNumber = 1,
  onClose,
  onSaved,
}: {
  step: UserGuideStep | null
  categories: string[]
  existingCategories: string[]
  defaultCategory?: string
  defaultAudience?: GuideAudience
  defaultStepNumber?: number
  onClose: () => void
  onSaved: (step: UserGuideStep, isNew: boolean) => void
}) {
  const [category, setCategory] = useState(step?.category || defaultCategory || '')
  const [stepNumber, setStepNumber] = useState(step?.stepNumber || defaultStepNumber)
  const [title, setTitle] = useState(step?.title || '')
  const [description, setDescription] = useState(step?.description || '')
  const [businessType, setBusinessType] = useState(step?.businessType || '')
  const [audience, setAudience] = useState<GuideAudience>(step?.audience || defaultAudience)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(step?.imageUrl || null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const allCategories = [...new Set([...categories, ...existingCategories])].sort()

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImageFile(file)
    const reader = new FileReader()
    reader.onload = (ev) => setImagePreview(ev.target?.result as string)
    reader.readAsDataURL(file)
  }

  async function handleSave() {
    if (!category || !title || !description) {
      setError('All fields are required')
      return
    }
    setSaving(true)
    setError('')
    try {
      let savedStep: UserGuideStep
      const payload = {
        category,
        stepNumber,
        title,
        description,
        businessType: businessType || null,
        audience,
      }
      if (step) {
        const result = await userGuideApi.update(step.id, payload)
        savedStep = result.step
      } else {
        const result = await userGuideApi.create(payload)
        savedStep = result.step
      }
      // Upload image if one was selected
      if (imageFile) {
        const uploadResult = await userGuideApi.uploadImage(savedStep.id, imageFile)
        if (uploadResult.step) savedStep = uploadResult.step
      }
      onSaved(savedStep, !step)
    } catch (err) {
      console.error('Save failed:', err)
      setError('Failed to save step')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h2 className="text-lg font-bold">{step ? 'Edit Guide Step' : 'Add Guide Step'}</h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg transition">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Section</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            >
              <option value="">Select a section...</option>
              {allCategories.map(c => (
                <option key={c} value={c}>
                  {CATEGORY_INFO[c] ? `${CATEGORY_INFO[c].icon} ${CATEGORY_INFO[c].label}` : c}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Audience</label>
              <select
                value={audience}
                onChange={e => setAudience(e.target.value as GuideAudience)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="tenant">Tenant users</option>
                <option value="admin">SaaS admin trainee</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Applies to</label>
              <select
                value={businessType}
                onChange={e => setBusinessType(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="">All business types</option>
                {BUSINESS_TYPES.map(t => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Step Number</label>
            <input
              type="number"
              min={1}
              value={stepNumber}
              onChange={e => setStepNumber(parseInt(e.target.value) || 1)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Title</label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Step title"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Detailed description of this step"
              rows={4}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm resize-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Step Image</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileSelect}
              className="hidden"
            />
            {imagePreview ? (
              <div className="relative inline-block">
                <img src={imagePreview} alt="Preview" className="h-32 w-32 object-cover rounded-lg border" />
                <button
                  type="button"
                  onClick={() => { setImageFile(null); setImagePreview(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
                  className="absolute -top-2 -right-2 p-1 bg-red-500 text-white rounded-full hover:bg-red-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-32 w-32 border-2 border-dashed border-gray-300 rounded-lg flex flex-col items-center justify-center hover:border-blue-500 hover:bg-blue-50 transition"
              >
                <Upload className="h-6 w-6 text-gray-400 mb-1" />
                <span className="text-xs text-gray-500">Upload Image</span>
              </button>
            )}
            {imagePreview && !imageFile && step?.imageUrl && (
              <p className="text-xs text-gray-400 mt-1">Current image. Select a new file to replace.</p>
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-3 p-6 border-t border-gray-200 bg-gray-50">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-100 transition"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {step ? 'Update' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  )
}
