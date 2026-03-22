import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useProjectsWithCache } from '../hooks/useProjectsWithCache';
import { supabase } from '../lib/supabase';
import {
  ArrowLeft, Search, Filter, Download, Eye, Film, Image, FileText, 
  ArrowUpDown, Folder, ZoomIn, X, ChevronRight
} from 'lucide-react';

interface ProjectSOPEvidence {
  id: string;
  milestone_id: string;
  type: 'photo' | 'video' | 'document';
  url: string;
  thumbnail_url?: string;
  title: string;
  description?: string;
  uploaded_by: string;
  uploaded_at: string;
  evidence_type: string;
}

export default function ProjectMedia() {
  const navigate = useNavigate();
  const { projectId } = useParams();
  const { user } = useAuth();
  const { ongoingProjects, completedProjects } = useProjectsWithCache(user?.id || '');

  // Find the project
  const project = projectId ? [...ongoingProjects, ...completedProjects].find(p => p.id === projectId) : null;

  const [media, setMedia] = useState<ProjectSOPEvidence[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Filter & Sort state
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'image' | 'video' | 'document'>('all');
  const [mediaCategoryFilter, setMediaCategoryFilter] = useState<string>('all');
  const [mediaSortBy, setMediaSortBy] = useState<'date' | 'name' | 'type' | 'size'>('date');
  const [mediaSortOrder, setMediaSortOrder] = useState<'asc' | 'desc'>('desc');
  const [mediaSearchQuery, setMediaSearchQuery] = useState('');
  const [selectedSOPView, setSelectedSOPView] = useState<'grid' | 'timeline'>('grid');

  // Lightbox state
  const [selectedMediaItem, setSelectedMediaItem] = useState<ProjectSOPEvidence | null>(null);
  const [showMediaLightbox, setShowMediaLightbox] = useState(false);

  // Format date helper
  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  // Load media on mount (without blocking UI)
  useEffect(() => {
    if (projectId) {
      loadProjectMedia();
    }
  }, [projectId]);

  const loadProjectMedia = async () => {
    try {
      setLoadingMedia(true);

      const { data: videos } = await supabase
        .from('project_milestone_videos')
        .select('*')
        .eq('contract_id', projectId)
        .order('created_at', { ascending: false });

      const { data: taskEvidence } = await supabase
        .from('task_evidence')
        .select('*')
        .eq('contract_id', projectId)
        .order('created_at', { ascending: false });

      const { data: photos } = await supabase
        .from('field_verification')
        .select('*')
        .eq('contract_id', projectId)
        .order('photo_upload_timestamp', { ascending: false });

      const sharedEvidenceIds = new Set(
        (taskEvidence || [])
          .map(t => t.shared_field_verification_id)
          .filter((id): id is string => Boolean(id))
      );

      const evidence: ProjectSOPEvidence[] = [
        ...(videos?.map(v => ({
          id: v.id,
          milestone_id: v.milestone_id,
          type: 'video' as const,
          url: v.url,
          thumbnail_url: v.thumbnail_url,
          title: v.title,
          description: v.description,
          uploaded_by: v.uploaded_by,
          uploaded_at: v.created_at,
          evidence_type: 'process'
        })) || []),
        ...(taskEvidence?.map(t => ({
          id: t.id,
          milestone_id: t.milestone_id,
          type: (t.file_type === 'video' ? 'video' : 'photo') as const,
          url: t.file_url,
          thumbnail_url: t.thumbnail_url || t.file_url,
          title: t.evidence_title || t.file_name,
          description: t.evidence_description,
          uploaded_by: t.uploaded_by_email || 'Unknown',
          uploaded_at: t.created_at,
          evidence_type: t.shared_field_verification_id ? 'shared-task' : 'task'
        })) || []),
        ...(photos?.filter(p => !sharedEvidenceIds.has(p.id)).map(p => ({
          id: p.id,
          milestone_id: p.milestone_id,
          type: 'photo' as const,
          url: p.photo_url,
          thumbnail_url: p.photo_url,
          title: p.task_name,
          description: p.task_description,
          uploaded_by: p.contractor_id,
          uploaded_at: p.photo_upload_timestamp,
          evidence_type: p.gps_latitude ? 'verification' : 'documentation'
        })) || [])
      ];

      setMedia(evidence);
    } catch (err) {
      console.error('Failed to load project media:', err);
    } finally {
      setLoadingMedia(false);
      setLoaded(true);
    }
  };

  // Handle proper download with correct MIME type
  const handleDownload = (url: string, filename: string) => {
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = filename || 'media-file';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error('Download failed:', error);
      // Fallback: open in new window
      window.open(url, '_blank');
    }
  };

  // Filter media based on all criteria
  const filteredMedia = media.filter(item => {
    const matchesType = mediaTypeFilter === 'all' || item.type === mediaTypeFilter;
    const matchesCategory = mediaCategoryFilter === 'all' || item.evidence_type === mediaCategoryFilter;
    const matchesSearch = mediaSearchQuery === '' ||
      item.title.toLowerCase().includes(mediaSearchQuery.toLowerCase()) ||
      (item.description || '').toLowerCase().includes(mediaSearchQuery.toLowerCase());
    return matchesType && matchesCategory && matchesSearch;
  });

  // Sort media
  const sortedMedia = [...filteredMedia].sort((a, b) => {
    let comparison = 0;

    switch (mediaSortBy) {
      case 'date':
        comparison = new Date(a.uploaded_at).getTime() - new Date(b.uploaded_at).getTime();
        break;
      case 'name':
        comparison = a.title.localeCompare(b.title);
        break;
      case 'type':
        comparison = a.type.localeCompare(b.type);
        break;
      case 'size':
        comparison = new Date(a.uploaded_at).getTime() - new Date(b.uploaded_at).getTime();
        break;
      default:
        comparison = 0;
    }

    return mediaSortOrder === 'asc' ? comparison : -comparison;
  });

  // Get unique categories
  const categories = ['all', ...new Set(media.map(item => item.evidence_type))];

  if (!project) {
    return (
      <div className="min-h-screen bg-slate-50 pt-24">
        <div className="max-w-7xl mx-auto px-6 py-12">
          <button
            onClick={() => navigate('/projects')}
            className="flex items-center gap-2 text-blue-600 hover:text-blue-700 font-medium mb-8"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Projects
          </button>
          <div className="bg-white rounded-lg shadow p-8 text-center">
            <p className="text-slate-600">Project not found</p>
          </div>
        </div>
      </div>
    );
  }

  // Lightbox component
  if (showMediaLightbox && selectedMediaItem) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-95 z-50 overflow-y-auto flex items-center justify-center pt-24">
        <div className="max-w-4xl mx-auto p-6 w-full">
          <div className="relative">
            {/* Close button */}
            <button
              onClick={() => setShowMediaLightbox(false)}
              className="absolute -top-12 right-0 p-2 hover:bg-white hover:bg-opacity-10 rounded-lg transition"
            >
              <X className="w-6 h-6 text-white" />
            </button>

            {/* Media Display */}
            <div className="mb-6 bg-black rounded-lg overflow-hidden">
              {selectedMediaItem.type === 'video' ? (
                <video
                  controls
                  className="w-full max-h-[70vh] object-contain"
                  src={selectedMediaItem.url}
                />
              ) : (
                <img
                  src={selectedMediaItem.url}
                  alt={selectedMediaItem.title}
                  className="w-full max-h-[70vh] object-contain"
                  onError={(e) => {
                    e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"%3E%3Crect x="3" y="3" width="18" height="18" rx="2"/%3E%3Ccircle cx="8.5" cy="8.5" r="1.5"/%3E%3Cpath d="M21 15l-5-5L5 21"/%3E%3C/svg%3E';
                  }}
                />
              )}
            </div>

            {/* Media Info */}
            <div className="text-white">
              <h3 className="text-2xl font-bold mb-2">{selectedMediaItem.title}</h3>
              <p className="text-slate-300 mb-4">{selectedMediaItem.description || 'No description'}</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6 text-sm">
                <div>
                  <p className="text-slate-400">Type</p>
                  <p className="font-medium capitalize">{selectedMediaItem.type === 'photo' ? 'Image' : selectedMediaItem.type}</p>
                </div>
                <div>
                  <p className="text-slate-400">Category</p>
                  <p className="font-medium capitalize">{selectedMediaItem.evidence_type}</p>
                </div>
                <div>
                  <p className="text-slate-400">Uploaded</p>
                  <p className="font-medium">{formatDate(selectedMediaItem.uploaded_at)}</p>
                </div>
                <div>
                  <p className="text-slate-400">By</p>
                  <p className="font-medium truncate">{selectedMediaItem.uploaded_by}</p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3">
                <button
                  onClick={() => handleDownload(selectedMediaItem.url, selectedMediaItem.title)}
                  className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition font-medium flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Download
                </button>
                <button
                  onClick={() => setShowMediaLightbox(false)}
                  className="flex-1 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pt-24 pb-12">
      <div className="max-w-7xl mx-auto px-6">
        {/* Header with back button */}
        <div className="mb-8">
          <button
            onClick={() => navigate('/projects')}
            className="flex items-center gap-2 text-blue-600 hover:text-blue-700 font-medium mb-6 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Projects
          </button>
          <div className="bg-white rounded-lg shadow p-6">
            <h1 className="text-3xl font-bold text-slate-900 mb-2">Project Media</h1>
            <p className="text-slate-600">
              {project.client_name} - Contract #{project.contract_number}
            </p>
          </div>
        </div>

        {/* Main content */}
        <div className="bg-white rounded-lg shadow">
          {/* Filters & Search Section */}
          <div className="p-6 border-b border-slate-200 bg-slate-50">
            {/* Search Bar */}
            <div className="mb-4 relative">
              <Search className="absolute left-3 top-3 w-4 h-4 text-slate-500" />
              <input
                type="text"
                placeholder="Search by title or description..."
                value={mediaSearchQuery}
                onChange={(e) => setMediaSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Filter & Sort Controls - Horizontal Layout */}
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {/* Type Filter */}
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Type</label>
                <select
                  value={mediaTypeFilter}
                  onChange={(e) => setMediaTypeFilter(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                >
                  <option value="all">All Types</option>
                  <option value="image">Images</option>
                  <option value="video">Videos</option>
                  <option value="document">Documents</option>
                </select>
              </div>

              {/* Category Filter */}
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Category</label>
                <select
                  value={mediaCategoryFilter}
                  onChange={(e) => setMediaCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                >
                  {categories.map(cat => (
                    <option key={cat} value={cat}>
                      {cat === 'all' ? 'All' : cat.charAt(0).toUpperCase() + cat.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Sort By */}
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Sort By</label>
                <select
                  value={mediaSortBy}
                  onChange={(e) => setMediaSortBy(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                >
                  <option value="date">Date</option>
                  <option value="name">Name</option>
                  <option value="type">Type</option>
                  <option value="size">Size</option>
                </select>
              </div>

              {/* Sort Order */}
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Order</label>
                <button
                  onClick={() => setMediaSortOrder(mediaSortOrder === 'asc' ? 'desc' : 'asc')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium flex items-center justify-center gap-1"
                >
                  <ArrowUpDown className="w-4 h-4" />
                  {mediaSortOrder === 'asc' ? 'ASC' : 'DESC'}
                </button>
              </div>

              {/* View Toggle */}
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">View</label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setSelectedSOPView('grid')}
                    className={`flex-1 px-2 py-2 rounded-lg font-medium text-sm transition ${
                      selectedSOPView === 'grid'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Grid
                  </button>
                  <button
                    onClick={() => setSelectedSOPView('timeline')}
                    className={`flex-1 px-2 py-2 rounded-lg font-medium text-sm transition ${
                      selectedSOPView === 'timeline'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    List
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Media Content */}
          <div className="p-6">
            {/* Only show empty state if loaded and no content */}
            {loaded && sortedMedia.length === 0 ? (
              <div className="text-center py-12">
                <Folder className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="text-slate-600">
                  {mediaSearchQuery || mediaTypeFilter !== 'all' || mediaCategoryFilter !== 'all'
                    ? 'No media matches your filters'
                    : 'No media uploaded yet'}
                </p>
              </div>
            ) : (
              <>
                {selectedSOPView === 'grid' ? (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {sortedMedia.map((item) => (
                      <div
                        key={item.id}
                        className="group relative bg-slate-100 rounded-lg overflow-hidden hover:shadow-lg transition"
                      >
                        {item.type === 'video' ? (
                          <div className="aspect-video bg-gradient-to-br from-slate-300 to-slate-400 flex items-center justify-center">
                            <Film className="w-8 h-8 text-slate-600" />
                          </div>
                        ) : item.type === 'document' ? (
                          <div className="aspect-square bg-gradient-to-br from-blue-200 to-blue-300 flex items-center justify-center">
                            <FileText className="w-8 h-8 text-blue-600" />
                          </div>
                        ) : (
                          <img
                            src={item.thumbnail_url || item.url}
                            alt={item.title}
                            className="w-full aspect-square object-cover"
                            onError={(e) => {
                              e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"%3E%3Crect x="3" y="3" width="18" height="18" rx="2"/%3E%3Ccircle cx="8.5" cy="8.5" r="1.5"/%3E%3Cpath d="M21 15l-5-5L5 21"/%3E%3C/svg%3E';
                            }}
                          />
                        )}

                        <div className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-50 transition flex items-center justify-center gap-3">
                          <button
                            onClick={() => {
                              setSelectedMediaItem(item);
                              setShowMediaLightbox(true);
                            }}
                            className="opacity-0 group-hover:opacity-100 transition p-2 bg-white rounded-full hover:bg-slate-100"
                          >
                            <Eye className="w-5 h-5 text-slate-900" />
                          </button>
                          <button
                            onClick={() => handleDownload(item.url, item.title)}
                            className="opacity-0 group-hover:opacity-100 transition p-2 bg-white rounded-full hover:bg-slate-100"
                          >
                            <Download className="w-5 h-5 text-slate-900" />
                          </button>
                        </div>

                        <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition">
                          <span className="text-xs font-medium px-2 py-1 bg-blue-600 text-white rounded capitalize">
                            {item.type === 'photo' ? 'Image' : item.type}
                          </span>
                        </div>

                        <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black to-transparent p-3 opacity-0 group-hover:opacity-100 transition">
                          <p className="text-white text-sm font-semibold truncate">{item.title}</p>
                          <p className="text-gray-300 text-xs">{formatDate(item.uploaded_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {sortedMedia.map((item) => (
                      <div
                        key={item.id}
                        className="flex gap-4 p-4 border border-slate-200 rounded-lg hover:bg-slate-50 transition cursor-pointer group"
                        onClick={() => {
                          setSelectedMediaItem(item);
                          setShowMediaLightbox(true);
                        }}
                      >
                        <div className="w-20 h-20 bg-slate-200 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center">
                          {item.type === 'video' ? (
                            <Film className="w-8 h-8 text-slate-500" />
                          ) : item.type === 'document' ? (
                            <FileText className="w-8 h-8 text-blue-600" />
                          ) : (
                            <img
                              src={item.thumbnail_url || item.url}
                              alt={item.title}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"%3E%3Crect x="3" y="3" width="18" height="18" rx="2"/%3E%3Ccircle cx="8.5" cy="8.5" r="1.5"/%3E%3Cpath d="M21 15l-5-5L5 21"/%3E%3C/svg%3E';
                              }}
                            />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between mb-2 gap-2">
                            <div className="min-w-0 flex-1">
                              <h4 className="font-semibold text-slate-900 truncate">{item.title}</h4>
                              <p className="text-sm text-slate-600 truncate">{item.description || 'No description'}</p>
                            </div>
                            <span className="text-xs font-medium px-2 py-1 bg-blue-100 text-blue-700 rounded capitalize flex-shrink-0 whitespace-nowrap">
                              {item.evidence_type}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                            <span>{formatDate(item.uploaded_at)}</span>
                            <span className="capitalize">Type: {item.type === 'photo' ? 'Image' : item.type}</span>
                            <span>By: {item.uploaded_by}</span>
                          </div>
                        </div>
                        <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition flex-shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMediaItem(item);
                              setShowMediaLightbox(true);
                            }}
                            className="p-2 bg-blue-100 hover:bg-blue-200 rounded-lg transition"
                          >
                            <Eye className="w-4 h-4 text-blue-600" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownload(item.url, item.title);
                            }}
                            className="p-2 bg-slate-200 hover:bg-slate-300 rounded-lg transition"
                          >
                            <Download className="w-4 h-4 text-slate-600" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="p-6 border-t border-slate-200 bg-slate-50 flex justify-between items-center">
            <p className="text-sm text-slate-600">
              Showing <span className="font-medium">{sortedMedia.length}</span> of <span className="font-medium">{media.length}</span> items
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
